'use client'

import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Modal } from '@/components/ui/modal'
import {
  Search,
  Plus,
  Link2,
  FileText,
  Copy,
  Check,
  MessageCircle,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import {
  logOfflinePayment,
  confirmPendingPayment,
  createCustomPaymentLink,
  verifyPhonePeOrder,
} from '@/actions/fees'
import { SITE_URL } from '@/lib/utils/constants'
import { formatCurrency, formatDate, whatsappDirectLink } from '@/lib/utils/format'

interface Payment {
  id: string
  amount: number
  source: string
  notes: string | null
  paid_at: string
  for_month: string | null
  status?: string | null
  receipt_number?: string | null
  phonepe_transaction_id?: string | null
  razorpay_payment_id?: string | null
  student: {
    id?: string
    name: string
    phone?: string | null
    batch?: { name: string } | null
  } | null
}

interface StudentOption {
  id: string
  name: string
  phone: string
  email?: string | null
  status?: string
  batch_id?: string | null
  programme_id?: string | null
  programme?: { id?: string; name: string; fees_monthly?: number | null } | null
}

interface BatchOption {
  id: string
  name: string
  days?: string[] | null
  time_start?: string | null
  programme_id: string
  status?: string
  programme?: { id?: string; name: string; fees_monthly?: number | null } | null
}

interface PaymentOrderRow {
  id: string
  razorpay_order_id: string
  gateway_provider?: string | null
  amount: number
  status: string
  plan?: string | null
  student_id?: string | null
  student_name?: string | null
  student_phone?: string | null
  student_email?: string | null
  programme_id?: string | null
  batch_id?: string | null
  phonepe_transaction_id?: string | null
  razorpay_payment_id?: string | null
  webhook_payload?: unknown
  created_at: string
  programme?: { name: string } | null
  batch?: { name: string } | null
}

function currentMonthValue(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

function monthLabel(for_month: string | null, paid_at: string): string {
  const d = new Date(for_month || paid_at)
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
}

function readOrderMeta(payload: unknown): Record<string, any> {
  if (!payload || typeof payload !== 'object') return {}
  const p = payload as Record<string, any>
  return p.orderMeta && typeof p.orderMeta === 'object' ? p.orderMeta : {}
}

export function FeeTable({
  initialPayments,
  students,
  batches = [],
  initialOrders = [],
}: {
  initialPayments: Payment[]
  students: StudentOption[]
  batches?: BatchOption[]
  initialOrders?: PaymentOrderRow[]
}) {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<'ledger' | 'orders'>('ledger')
  const [search, setSearch] = useState('')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [orderStatusFilter, setOrderStatusFilter] = useState('all')

  // Log offline payment modal
  const [isOpen, setIsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({
    studentId: '',
    batchId: '',
    amount: '',
    source: 'cash',
    notes: '',
    month: currentMonthValue(),
    isPartial: false,
  })

  // Custom payment link modal
  const [isLinkOpen, setIsLinkOpen] = useState(false)
  const [linkBusy, setLinkBusy] = useState(false)
  const [linkForm, setLinkForm] = useState({
    studentId: '',
    studentName: '',
    studentPhone: '',
    studentEmail: '',
    batchId: '',
    standardFee: '',
    customAmount: '',
    forMonth: currentMonthValue(),
    isPartial: false,
    notes: '',
  })
  const [generatedLink, setGeneratedLink] = useState<{
    paymentUrl: string
    whatsappDirectUrl: string
    whatsappSent: boolean
    whatsappError?: string
    studentName: string
    amount: number
  } | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [verifyingId, setVerifyingId] = useState<string | null>(null)

  const [feedback, setFeedback] = useState<{
    ok: boolean
    text: string
    receiptUrl?: string
    receiptNumber?: string
    whatsappDirectUrl?: string
  } | null>(null)

  const payments = initialPayments || []
  const orders = initialOrders || []

  const filtered = payments.filter((p) => {
    const hay = `${p.student?.name ?? ''} ${p.student?.phone ?? ''} ${p.notes ?? ''} ${p.receipt_number ?? ''}`.toLowerCase()
    if (search && !hay.includes(search.toLowerCase())) return false
    if (sourceFilter !== 'all' && p.source !== sourceFilter) return false
    return true
  })

  const filteredOrders = orders.filter((o) => {
    const meta = readOrderMeta(o.webhook_payload)
    const hay = `${o.student_name ?? ''} ${o.student_phone ?? ''} ${o.razorpay_order_id ?? ''} ${o.phonepe_transaction_id ?? ''} ${o.programme?.name ?? ''} ${meta.notes ?? ''}`.toLowerCase()
    if (search && !hay.includes(search.toLowerCase())) return false
    if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false
    return true
  })

  const [visibleCount, setVisibleCount] = useState(25)
  const visible = filtered.slice(0, visibleCount)

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(null), 2000)
    } catch {
      // Fallback ignored
    }
  }

  const handleSelectOfflineStudent = (studentId: string) => {
    const st = students.find((s) => s.id === studentId)
    const defaultFee = st?.programme?.fees_monthly ? String(st.programme.fees_monthly) : form.amount
    setForm((prev) => ({
      ...prev,
      studentId,
      batchId: st?.batch_id || '',
      amount: defaultFee || prev.amount,
    }))
  }

  const handleSelectLinkStudent = (studentId: string) => {
    const st = students.find((s) => s.id === studentId)
    if (!st) {
      setLinkForm((prev) => ({ ...prev, studentId: '' }))
      return
    }
    const fee = st.programme?.fees_monthly ? String(st.programme.fees_monthly) : ''
    setLinkForm((prev) => ({
      ...prev,
      studentId,
      studentName: st.name || '',
      studentPhone: st.phone || '',
      studentEmail: st.email || '',
      batchId: st.batch_id || '',
      standardFee: fee,
      customAmount: prev.customAmount || fee,
    }))
  }

  const submitOffline = async () => {
    setBusy(true)
    setFeedback(null)
    const res = await logOfflinePayment(
      form.studentId,
      Number(form.amount),
      form.source,
      form.notes,
      form.month,
      form.batchId || null,
      form.isPartial,
    )
    setBusy(false)
    if (res.success) {
      setFeedback({
        ok: true,
        text: `Payment recorded · Receipt #${res.receiptNumber ?? ''}`,
        receiptUrl: res.receiptUrl,
        receiptNumber: res.receiptNumber,
        whatsappDirectUrl: res.whatsappDirectUrl,
      })
      setIsOpen(false)
      setForm({
        studentId: '',
        batchId: '',
        amount: '',
        source: 'cash',
        notes: '',
        month: currentMonthValue(),
        isPartial: false,
      })
      router.refresh()
    } else {
      setFeedback({ ok: false, text: res.error ?? 'Could not log payment' })
    }
  }

  const submitCustomLink = async () => {
    setLinkBusy(true)
    setFeedback(null)
    const selectedBatch = batches.find((b) => b.id === linkForm.batchId)
    const res = await createCustomPaymentLink({
      studentId: linkForm.studentId || '',
      studentName: linkForm.studentName,
      studentPhone: linkForm.studentPhone,
      studentEmail: linkForm.studentEmail,
      programmeId: selectedBatch?.programme_id || '',
      batchId: linkForm.batchId || '',
      standardFee: linkForm.standardFee ? Number(linkForm.standardFee) : 0,
      customAmount: Number(linkForm.customAmount),
      forMonth: linkForm.forMonth,
      isPartial: linkForm.isPartial,
      notes: linkForm.notes,
    })
    setLinkBusy(false)
    if (res.success && res.paymentUrl) {
      setGeneratedLink({
        paymentUrl: res.paymentUrl,
        whatsappDirectUrl: res.whatsappDirectUrl || '',
        whatsappSent: Boolean(res.whatsappSent),
        whatsappError: res.whatsappError,
        studentName: linkForm.studentName,
        amount: Number(linkForm.customAmount),
      })
      router.refresh()
    } else {
      setFeedback({ ok: false, text: res.error ?? 'Could not generate payment link' })
    }
  }

  const handleVerifyOrder = async (orderId: string) => {
    setVerifyingId(orderId)
    const res = await verifyPhonePeOrder(orderId)
    setVerifyingId(null)
    if (res.success) {
      setFeedback({ ok: true, text: res.message || 'Order status updated.' })
      router.refresh()
    } else {
      setFeedback({ ok: false, text: res.error || 'Could not verify PhonePe status' })
    }
  }

  const batchOptions = batches.map((b) => ({
    value: b.id,
    label: `${b.programme?.name ? `${b.programme.name} · ` : ''}${b.name}${
      b.programme?.fees_monthly ? ` (₹${b.programme.fees_monthly}/mo)` : ''
    }`,
  }))

  const pendingOrFailedOrdersCount = orders.filter(
    (o) => o.status === 'pending' || o.status === 'created',
  ).length

  return (
    <div className="bg-surface rounded-card border border-line overflow-hidden">
      {/* Top Tabs + Search + Actions */}
      <div className="p-4 border-b border-line bg-canvas-muted/50 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-line bg-white p-1">
            <button
              type="button"
              onClick={() => setActiveTab('ledger')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                activeTab === 'ledger'
                  ? 'bg-ink text-white'
                  : 'text-ink-2 hover:text-ink'
              }`}
            >
              Fee Ledger ({payments.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('orders')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'orders'
                  ? 'bg-ink text-white'
                  : 'text-ink-2 hover:text-ink'
              }`}
            >
              Payment Links &amp; PhonePe Orders ({orders.length})
              {pendingOrFailedOrdersCount > 0 && (
                <span className="rounded-full bg-gold text-ink px-1.5 py-0.5 text-[10px]">
                  {pendingOrFailedOrdersCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              className="flex items-center gap-2 whitespace-nowrap"
              onClick={() => {
                setGeneratedLink(null)
                setIsLinkOpen(true)
              }}
            >
              <Link2 size={16} /> Create Payment Link
            </Button>
            <Button
              className="flex items-center gap-2 whitespace-nowrap"
              onClick={() => setIsOpen(true)}
            >
              <Plus size={16} /> Log Cash / Offline Payment
            </Button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-between items-center">
          <div className="relative w-full sm:max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-2" size={18} />
            <Input
              placeholder="Search student, phone, receipt or order..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-10"
            />
          </div>

          {activeTab === 'ledger' ? (
            <Select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              options={[
                { label: 'All Sources', value: 'all' },
                { label: 'Cash', value: 'cash' },
                { label: 'UPI (Offline)', value: 'upi_offline' },
                { label: 'PhonePe', value: 'phonepe' },
                { label: 'Razorpay', value: 'razorpay' },
              ]}
            />
          ) : (
            <Select
              value={orderStatusFilter}
              onChange={(e) => setOrderStatusFilter(e.target.value)}
              options={[
                { label: 'All Statuses', value: 'all' },
                { label: 'Paid (Confirmed)', value: 'webhook_processed' },
                { label: 'Link Created / Unpaid', value: 'created' },
                { label: 'Gateway Pending', value: 'pending' },
                { label: 'Failed / Cancelled', value: 'failed' },
              ]}
            />
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`mx-4 mt-4 rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
            feedback.ok
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
              : 'border-red-300 bg-red-50 text-red-950'
          }`}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            {feedback.ok ? (
              <CheckCircle2 size={16} className="text-emerald-700 shrink-0" />
            ) : (
              <AlertCircle size={16} className="text-red-700 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <div className="flex items-center gap-2">
            {feedback.receiptUrl && (
              <a
                href={feedback.receiptUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md bg-ink text-white px-3 py-1.5 text-xs font-bold hover:bg-ink/90"
              >
                <FileText size={13} /> View / Print Receipt
              </a>
            )}
            {feedback.whatsappDirectUrl && (
              <a
                href={feedback.whatsappDirectUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 text-white px-3 py-1.5 text-xs font-bold hover:bg-emerald-700"
              >
                <MessageCircle size={13} /> Share Receipt on WhatsApp
              </a>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs underline opacity-75 hover:opacity-100 ml-1 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: FEE LEDGER */}
      {activeTab === 'ledger' && (
        <>
          <div className="w-full overflow-x-auto scrollbar-thin mt-2">
            <table className="w-full min-w-[760px] text-left border-collapse">
              <thead>
                <tr className="bg-canvas-muted border-b border-line">
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Date</th>
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Month</th>
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Student</th>
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Amount</th>
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Method</th>
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Status</th>
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Notes</th>
                  <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {visible.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-ink-2">
                      No payment records found.
                    </td>
                  </tr>
                ) : (
                  visible.map((p) => {
                    const isPaid = p.status === 'confirmed' || !p.status
                    const isRejected = p.status === 'rejected'
                    return (
                      <tr key={p.id} className="hover:bg-canvas-muted transition-colors">
                        <td className="px-4 py-3.5 text-sm text-ink-2">{formatDate(p.paid_at)}</td>
                        <td className="px-4 py-3.5 text-sm text-ink-2">{monthLabel(p.for_month, p.paid_at)}</td>
                        <td className="px-4 py-3.5">
                          <p className="font-medium text-ink">{p.student?.name || '—'}</p>
                          {p.student?.batch?.name && (
                            <p className="text-[11px] text-ink-3">{p.student.batch.name}</p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-semibold tabular-nums">{formatCurrency(p.amount)}</td>
                        <td className="px-4 py-3.5">
                          <Badge
                            variant={
                              p.source === 'phonepe' || p.source === 'razorpay'
                                ? 'green'
                                : p.source === 'upi_offline'
                                  ? 'blue'
                                  : 'default'
                            }
                          >
                            {p.source === 'upi_offline'
                              ? 'UPI'
                              : p.source === 'phonepe'
                                ? 'PhonePe'
                                : p.source.toUpperCase()}
                          </Badge>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-col gap-1.5">
                            <span
                              className={`inline-flex w-fit items-center rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                                isRejected
                                  ? 'bg-red-100 text-red-800'
                                  : isPaid
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {isRejected ? 'Rejected' : isPaid ? 'Paid' : 'Pending'}
                            </span>
                            {p.receipt_number && (
                              <span className="text-[10px] font-mono text-ink-3">{p.receipt_number}</span>
                            )}
                            {p.status === 'pending' && (
                              <div className="flex gap-1.5 pt-1">
                                <Button
                                  size="sm"
                                  onClick={async () => {
                                    const res = await confirmPendingPayment(p.id, true)
                                    setFeedback(
                                      res.success
                                        ? {
                                            ok: true,
                                            text: 'Payment confirmed',
                                            receiptUrl: `/receipt/${p.id}`,
                                          }
                                        : { ok: false, text: res.error || 'Could not confirm' },
                                    )
                                    if (res.success) router.refresh()
                                  }}
                                >
                                  Confirm
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={async () => {
                                    const res = await confirmPendingPayment(p.id, false)
                                    setFeedback(
                                      res.success
                                        ? { ok: true, text: 'Payment rejected' }
                                        : { ok: false, text: res.error || 'Could not reject' },
                                    )
                                    if (res.success) router.refresh()
                                  }}
                                >
                                  Reject
                                </Button>
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-sm text-ink-2 max-w-[220px]">
                          {p.notes || '—'}
                        </td>
                        <td className="px-4 py-3.5">
                          {isPaid ? (
                            <div className="flex items-center gap-2">
                              <a
                                href={`/receipt/${p.id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-ink hover:bg-bg-2"
                              >
                                <FileText size={13} /> Receipt
                              </a>
                              {p.student?.phone && (
                                <a
                                  href={whatsappDirectLink(
                                    p.student.phone,
                                    `Hi ${p.student.name}, here is your payment receipt (${formatCurrency(p.amount)}) from Rhythmzz Academy: ${SITE_URL}/receipt/${p.id}`,
                                  )}
                                  target="_blank"
                                  rel="noreferrer"
                                  title="Send receipt via WhatsApp"
                                  className="inline-flex items-center justify-center rounded-md border border-emerald-300 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100"
                                >
                                  <MessageCircle size={14} />
                                </a>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-ink-3">—</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {visibleCount < filtered.length && (
            <div className="p-4 border-t border-line flex justify-center">
              <Button variant="outline" onClick={() => setVisibleCount((c) => c + 25)}>
                Show More ({filtered.length - visibleCount} remaining)
              </Button>
            </div>
          )}
        </>
      )}

      {/* TAB 2: PAYMENT LINKS & PHONEPE ORDERS */}
      {activeTab === 'orders' && (
        <div className="w-full overflow-x-auto scrollbar-thin mt-2">
          <table className="w-full min-w-[820px] text-left border-collapse">
            <thead>
              <tr className="bg-canvas-muted border-b border-line">
                <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Created</th>
                <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Payer</th>
                <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Type / Batch</th>
                <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Amount</th>
                <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Status</th>
                <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Order / Txn ID</th>
                <th scope="col" className="px-4 py-3.5 text-xs font-display tracking-[1.5px] text-ink-2 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-ink-2">
                    No gateway orders or custom payment links found.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((o) => {
                  const meta = readOrderMeta(o.webhook_payload)
                  const isLink =
                    o.razorpay_order_id.startsWith('PAYLNK_') ||
                    o.razorpay_order_id.startsWith('RENTAL_')
                  const isPhonePeAttempt = o.razorpay_order_id.startsWith('PP_')
                  const linkUrl = `${SITE_URL}/pay/${o.razorpay_order_id}`
                  const waMessage = `Hi ${o.student_name || 'there'}! Here is your payment link for Rhythmzz Academy (${formatCurrency(o.amount)}): ${linkUrl}`

                  const statusStyle =
                    o.status === 'webhook_processed'
                      ? 'bg-emerald-100 text-emerald-800'
                      : o.status === 'failed'
                        ? 'bg-red-100 text-red-800'
                        : o.status === 'pending'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-sky-100 text-sky-900'

                  const statusLabel =
                    o.status === 'webhook_processed'
                      ? 'Paid'
                      : o.status === 'failed'
                        ? 'Failed'
                        : o.status === 'pending'
                          ? 'Pending (Bank)'
                          : isLink
                            ? 'Link Active (Unpaid)'
                            : 'Initiated (Unpaid)'

                  return (
                    <tr key={o.id} className="hover:bg-canvas-muted transition-colors">
                      <td className="px-4 py-3.5 text-xs text-ink-2 whitespace-nowrap">
                        {formatDate(o.created_at)}
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-semibold text-sm text-ink">{o.student_name || '—'}</p>
                        <p className="text-xs font-mono text-ink-3">{o.student_phone || '—'}</p>
                      </td>
                      <td className="px-4 py-3.5 text-xs">
                        <p className="font-bold uppercase tracking-wide text-ink-2">
                          {meta.kind === 'studio_rental'
                            ? 'Studio Rental'
                            : meta.kind === 'custom_payment_link'
                              ? meta.isPartial
                                ? 'Partial Payment Link'
                                : 'Custom Payment Link'
                              : o.plan || meta.planLabel || 'Enrolment'}
                        </p>
                        <p className="text-ink-3 mt-0.5">
                          {[o.programme?.name, o.batch?.name].filter(Boolean).join(' · ') ||
                            meta.notes ||
                            '—'}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 font-semibold tabular-nums">
                        {formatCurrency(o.amount)}
                        {meta.discountAmount > 0 && (
                          <span className="block text-[10px] text-emerald-700 font-bold">
                            Discount ₹{meta.discountAmount}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ${statusStyle}`}
                        >
                          {statusLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-xs font-mono text-ink-2">
                        <p className="truncate max-w-[180px]" title={o.razorpay_order_id}>
                          {o.razorpay_order_id}
                        </p>
                        {o.phonepe_transaction_id && (
                          <p className="text-[10px] text-ink-3 truncate max-w-[180px]" title={o.phonepe_transaction_id}>
                            Txn: {o.phonepe_transaction_id}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isLink && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => copyText(linkUrl, o.id)}
                              >
                                {copiedKey === o.id ? (
                                  <>
                                    <Check size={12} /> Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy size={12} /> Copy Link
                                  </>
                                )}
                              </Button>
                              {o.student_phone && o.status !== 'webhook_processed' && (
                                <a
                                  href={whatsappDirectLink(o.student_phone, waMessage)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 text-white px-2.5 py-1.5 text-xs font-bold hover:bg-emerald-700"
                                >
                                  <MessageCircle size={12} /> WhatsApp
                                </a>
                              )}
                            </>
                          )}
                          {isPhonePeAttempt && o.status !== 'webhook_processed' && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={verifyingId === o.razorpay_order_id}
                              onClick={() => handleVerifyOrder(o.razorpay_order_id)}
                            >
                              <RefreshCw
                                size={12}
                                className={verifyingId === o.razorpay_order_id ? 'animate-spin' : ''}
                              />
                              Verify PhonePe
                            </Button>
                          )}
                          {o.status === 'webhook_processed' && meta.receiptPaymentId && (
                            <a
                              href={`/receipt/${meta.receiptPaymentId}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2.5 py-1.5 text-xs font-bold text-ink hover:bg-bg-2"
                            >
                              <FileText size={12} /> Receipt
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL 1: Log Cash / Offline Payment (with Batch Selection & Partial Option) */}
      <Modal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title="Log Cash / Offline Payment"
        size="md"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-ink-2 mb-1">Student</label>
            <Select
              value={form.studentId}
              onChange={(e) => handleSelectOfflineStudent(e.target.value)}
              placeholder="Select a student"
              options={students.map((s) => ({
                value: s.id,
                label: `${s.name} (${s.phone})${s.status === 'pending' ? ' · Pending' : ''}`,
              }))}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-ink-2 mb-1">
              Assign / Confirm Batch (Optional)
            </label>
            <Select
              value={form.batchId}
              onChange={(e) => setForm({ ...form, batchId: e.target.value })}
              placeholder="Keep current batch / No batch change"
              options={batchOptions}
            />
            <p className="text-xs text-ink-3 mt-1">
              Selecting a batch automatically assigns the student and activates pending accounts.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-ink-2 mb-1">Amount (₹)</label>
              <Input
                type="number"
                min={1}
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-2 mb-1">Method</label>
              <Select
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                options={[
                  { label: 'Cash', value: 'cash' },
                  { label: 'UPI (Offline)', value: 'upi_offline' },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-ink-2 mb-1">Covers Month</label>
            <Input
              type="month"
              value={form.month}
              onChange={(e) => setForm({ ...form, month: e.target.value })}
            />
          </div>

          <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={form.isPartial}
              onChange={(e) => setForm({ ...form, isPartial: e.target.checked })}
              className="rounded border-line"
            />
            Mark as Partial Payment (remaining balance stays due in ledger)
          </label>

          <div>
            <label className="block text-sm font-medium text-ink-2 mb-1">Notes</label>
            <Input
              placeholder="e.g., Paid in cash at Neredmet desk, discounted fee"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>

          <div className="flex gap-3 pt-2">
            <Button onClick={submitOffline} disabled={busy || !form.studentId || !form.amount}>
              {busy ? 'Recording Payment...' : 'Record Payment & Generate Receipt'}
            </Button>
            <Button variant="outline" onClick={() => setIsOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      {/* MODAL 2: Create Custom / Discounted / Partial Payment Link */}
      <Modal
        isOpen={isLinkOpen}
        onClose={() => setIsLinkOpen(false)}
        title="Create Custom / Discounted Payment Link"
        size="md"
      >
        {generatedLink ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 space-y-2">
              <p className="text-sm font-bold text-emerald-950 flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-700" />
                Payment Link Created for {generatedLink.studentName} ({formatCurrency(generatedLink.amount)})
              </p>
              <p className="text-xs text-emerald-900">
                {generatedLink.whatsappSent
                  ? 'Automated WhatsApp reminder was dispatched! You can also copy or open the WhatsApp share link below.'
                  : 'Automated WhatsApp did not send — share directly using the 1-click WhatsApp button or Copy Link below.'}
              </p>
              {generatedLink.whatsappError && (
                <p className="text-[11px] font-mono text-amber-900 bg-amber-100 rounded px-2 py-1">
                  WhatsApp API note: {generatedLink.whatsappError}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold uppercase text-ink-3 mb-1">
                Shareable Checkout URL
              </label>
              <div className="flex gap-2">
                <Input readOnly value={generatedLink.paymentUrl} className="font-mono text-xs" />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => copyText(generatedLink.paymentUrl, 'generated-modal')}
                >
                  {copiedKey === 'generated-modal' ? <Check size={14} /> : <Copy size={14} />}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              {generatedLink.whatsappDirectUrl && (
                <a
                  href={generatedLink.whatsappDirectUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-md bg-emerald-600 text-white px-4 py-2 text-sm font-bold hover:bg-emerald-700"
                >
                  <MessageCircle size={16} /> Send via WhatsApp
                </a>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  setGeneratedLink(null)
                  setIsLinkOpen(false)
                }}
              >
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-ink-2 mb-1">
                Existing Student (Optional — prefills fields)
              </label>
              <Select
                value={linkForm.studentId}
                onChange={(e) => handleSelectLinkStudent(e.target.value)}
                placeholder="New student / Enter details below"
                options={students.map((s) => ({
                  value: s.id,
                  label: `${s.name} (${s.phone})`,
                }))}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-ink-2 mb-1">Student Name *</label>
                <Input
                  value={linkForm.studentName}
                  onChange={(e) => setLinkForm({ ...linkForm, studentName: e.target.value })}
                  placeholder="Full name"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-ink-2 mb-1">Phone Number *</label>
                <Input
                  value={linkForm.studentPhone}
                  onChange={(e) => setLinkForm({ ...linkForm, studentPhone: e.target.value })}
                  placeholder="10-digit mobile"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-2 mb-1">
                Assign Batch Upon Payment (Optional)
              </label>
              <Select
                value={linkForm.batchId}
                onChange={(e) => {
                  const batchId = e.target.value
                  const b = batches.find((x) => x.id === batchId)
                  const fee = b?.programme?.fees_monthly ? String(b.programme.fees_monthly) : linkForm.standardFee
                  setLinkForm({
                    ...linkForm,
                    batchId,
                    standardFee: fee,
                    customAmount: linkForm.customAmount || fee,
                  })
                }}
                placeholder="Select batch to auto-assign when paid"
                options={batchOptions}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-ink-2 mb-1">
                  Custom Payable Amount (₹) *
                </label>
                <Input
                  type="number"
                  min={1}
                  value={linkForm.customAmount}
                  onChange={(e) => setLinkForm({ ...linkForm, customAmount: e.target.value })}
                  placeholder="e.g., 1800"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-ink-2 mb-1">
                  Original / Standard Fee (₹ optional)
                </label>
                <Input
                  type="number"
                  min={0}
                  value={linkForm.standardFee}
                  onChange={(e) => setLinkForm({ ...linkForm, standardFee: e.target.value })}
                  placeholder="Shows discount savings"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-sm font-medium text-ink-2 mb-1">Covers Month</label>
                <Input
                  type="month"
                  value={linkForm.forMonth}
                  onChange={(e) => setLinkForm({ ...linkForm, forMonth: e.target.value })}
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-ink pb-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={linkForm.isPartial}
                  onChange={(e) => setLinkForm({ ...linkForm, isPartial: e.target.checked })}
                  className="rounded border-line"
                />
                Partial payment installment
              </label>
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-2 mb-1">Reason / Note (shown on checkout)</label>
              <Input
                value={linkForm.notes}
                onChange={(e) => setLinkForm({ ...linkForm, notes: e.target.value })}
                placeholder="e.g., Early-bird 20% discount / Installment 1 of 2"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <Button
                onClick={submitCustomLink}
                disabled={
                  linkBusy ||
                  !linkForm.studentName.trim() ||
                  !linkForm.studentPhone.trim() ||
                  !linkForm.customAmount
                }
              >
                {linkBusy ? 'Generating Link...' : 'Generate Shareable PhonePe Link'}
              </Button>
              <Button variant="outline" onClick={() => setIsLinkOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
