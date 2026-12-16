'use client'

import { useState } from 'react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import {
  Calendar as CalendarIcon,
  Clock,
  Mail,
  Phone,
  MessageCircle,
  ChevronLeft,
  ChevronRight,
  Link2,
  Copy,
  Check,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { approveRentalAvailability, confirmRental, cancelRental } from '@/actions/rentals'
import { RENTAL, SITE_URL } from '@/lib/utils/constants'
import { formatCurrency, formatDate, formatTime, telLink, whatsappDirectLink } from '@/lib/utils/format'

interface Rental {
  id: string
  name: string
  phone: string
  email: string | null
  preferred_date: string
  preferred_time_start: string
  preferred_time_end: string
  status: 'pending' | 'confirmed' | 'cancelled'
  admin_notes: string | null
  created_at: string
}

interface ParsedRentalMeta {
  availabilityApproved?: boolean
  paymentStatus?: 'awaiting_payment' | 'paid'
  feeAmount?: number
  paymentToken?: string
  note?: string | null
  transactionId?: string
}

function parseRentalNotes(raw: string | null): ParsedRentalMeta {
  if (!raw) return {}
  try {
    if (raw.trim().startsWith('{')) {
      return JSON.parse(raw) as ParsedRentalMeta
    }
  } catch {
    // ignore plain text note
  }
  return { note: raw }
}

function estimateDefaultFee(r: Rental): number {
  const [sh, sm] = (r.preferred_time_start || '0:0').split(':').map(Number)
  const [eh, em] = (r.preferred_time_end || '1:0').split(':').map(Number)
  const diffMins = Math.max(60, eh * 60 + em - (sh * 60 + sm))
  const hours = Math.max(1, Math.round((diffMins / 60) * 10) / 10)
  const day = new Date(`${r.preferred_date.slice(0, 10)}T00:00:00`).getDay()
  const rate = day === 0 || day === 6 ? RENTAL.weekendPerHour : RENTAL.weekdayPerHour
  return Math.round(hours * rate)
}

export function RentalCalendar({ initialRentals }: { initialRentals: Rental[] }) {
  const router = useRouter()
  const [view, setView] = useState<'list' | 'month'>('list')
  const [filter, setFilter] = useState<'pending' | 'confirmed' | 'cancelled' | 'all'>('pending')
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [results, setResults] = useState<
    Record<string, { ok: boolean; text: string; paymentUrl?: string; whatsappDirectUrl?: string }>
  >({})
  const [declining, setDeclining] = useState<Rental | null>(null)
  const [approving, setApproving] = useState<Rental | null>(null)
  const [approveAmount, setApproveAmount] = useState('')
  const [approveNote, setApproveNote] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())

  const rentals = initialRentals || []

  const copyLink = async (url: string, key: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(key)
      setTimeout(() => setCopiedId(null), 2000)
    } catch {
      // ignore
    }
  }

  const openApproveModal = (r: Rental) => {
    const meta = parseRentalNotes(r.admin_notes)
    setApproveAmount(String(meta.feeAmount || estimateDefaultFee(r)))
    setApproveNote(meta.note || '')
    setApproving(r)
  }

  const submitApproveAvailability = async () => {
    if (!approving) return
    const id = approving.id
    const amountNum = Number(approveAmount)
    setBusy((b) => ({ ...b, [id]: true }))
    setResults((r) => {
      const n = { ...r }
      delete n[id]
      return n
    })

    const res = await approveRentalAvailability(
      id,
      Number.isFinite(amountNum) && amountNum > 0 ? amountNum : undefined,
      approveNote,
    )

    setBusy((b) => ({ ...b, [id]: false }))
    setApproving(null)

    if (res.success) {
      const wa = (res as any).whatsapp
      setResults((r) => ({
        ...r,
        [id]: {
          ok: true,
          text:
            wa && !wa.success
              ? `Availability approved (₹${res.amount}). Automated WhatsApp API note: ${wa.error || 'use 1-click button below'}`
              : `Slot approved (awaiting payment of ₹${res.amount}) — payment link sent to renter!`,
          paymentUrl: res.paymentUrl,
          whatsappDirectUrl: res.whatsappDirectUrl,
        },
      }))
      router.refresh()
    } else {
      setResults((r) => ({ ...r, [id]: { ok: false, text: res.error ?? 'Could not approve availability' } }))
    }
  }

  const markCashPaidConfirm = async (id: string) => {
    setBusy((b) => ({ ...b, [id]: true }))
    const res = await confirmRental(id)
    setBusy((b) => ({ ...b, [id]: false }))
    if (res.success) {
      setResults((r) => ({ ...r, [id]: { ok: true, text: 'Marked confirmed & renter notified.' } }))
      router.refresh()
    } else {
      setResults((r) => ({ ...r, [id]: { ok: false, text: res.error ?? 'Could not confirm' } }))
    }
  }

  const decline = async (id: string) => {
    setBusy((b) => ({ ...b, [id]: true }))
    const res = await cancelRental(id)
    setBusy((b) => ({ ...b, [id]: false }))
    if (res.success) {
      const wa = (res as any).whatsapp
      setResults((r) => ({
        ...r,
        [id]: {
          ok: true,
          text: wa && !wa.success ? 'Declined — WhatsApp notify failed' : 'Declined — renter notified on WhatsApp',
        },
      }))
      router.refresh()
    } else {
      setResults((r) => ({ ...r, [id]: { ok: false, text: res.error ?? 'Action failed' } }))
    }
  }

  const phoneLinks = (r: Rental) => (
    <span className="inline-flex items-center gap-1">
      <a href={telLink(r.phone)} className="hover:text-ink focus-visible:focus-ring active:scale-[0.98]" aria-label={`Call ${r.name}`}>
        <Phone size={12} />
      </a>
      <a
        href={`https://wa.me/91${r.phone.replace(/\D/g, '').replace(/^91/, '')}`}
        target="_blank"
        rel="noreferrer"
        className="hover:text-green focus-visible:focus-ring active:scale-[0.98]"
        aria-label={`WhatsApp ${r.name}`}
      >
        <MessageCircle size={12} />
      </a>
    </span>
  )

  const shiftMonth = (delta: number) => {
    const d = new Date(year, month + delta, 1)
    setYear(d.getFullYear())
    setMonth(d.getMonth())
  }

  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const firstWeekday = new Date(year, month, 1).getDay()
  const monthKey = (day: number) => `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`

  const monthGrid = (
    <Card className="p-6 bg-surface">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-display text-xl text-ink">
          {new Date(year, month, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
        </h3>
        <div className="flex items-center gap-2">
          <button
            className="p-1.5 rounded-full border border-line-strong text-ink-2 hover:border-bl transition-colors focus-visible:focus-ring active:scale-[0.98]"
            onClick={() => shiftMonth(-1)}
            aria-label="Previous month"
          >
            <ChevronLeft size={16} />
          </button>
          <Button variant="outline" className="text-xs py-1.5" onClick={() => { setYear(now.getFullYear()); setMonth(now.getMonth()) }}>
            Today
          </Button>
          <button
            className="p-1.5 rounded-full border border-line-strong text-ink-2 hover:border-bl transition-colors focus-visible:focus-ring active:scale-[0.98]"
            onClick={() => shiftMonth(1)}
            aria-label="Next month"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 mb-1">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
          <div key={d} className="text-center text-[10px] font-display tracking-[2px] text-ink-2 uppercase py-1">{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: firstWeekday }).map((_, i) => (
          <div key={`pad-${i}`} className="min-h-[96px] bg-canvas-muted/40 rounded-md" />
        ))}
        {Array.from({ length: daysInMonth }).map((_, i) => {
          const day = i + 1
          const key = monthKey(day)
          const dayRentals = rentals
            .filter((r) => r.preferred_date.slice(0, 10) === key)
            .sort((a, b) => a.preferred_time_start.localeCompare(b.preferred_time_start))
          const isToday = key === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
          return (
            <div
              key={key}
              className={`min-h-[96px] rounded-md border p-1.5 flex flex-col gap-1 ${
                isToday ? 'border-bl bg-bl-pale/20' : 'border-line-subtle bg-canvas-muted/40'
              }`}
            >
              <span className={`text-[11px] font-semibold ${isToday ? 'text-bl-ink' : 'text-ink-2'}`}>{day}</span>
              {dayRentals.slice(0, 3).map((r) => {
                const meta = parseRentalNotes(r.admin_notes)
                return (
                  <div
                    key={r.id}
                    title={`${r.name} · ${formatTime(r.preferred_time_start)} - ${formatTime(r.preferred_time_end)}`}
                    className={`text-[10px] leading-tight px-1.5 py-1 rounded truncate ${
                      r.status === 'confirmed'
                        ? 'bg-green/15 text-green-ink'
                        : r.status === 'cancelled'
                          ? 'bg-line-strong text-ink-2 line-through'
                          : meta.availabilityApproved
                            ? 'bg-sky-100 text-sky-900'
                            : 'bg-gold/15 text-gold-ink'
                    }`}
                  >
                    {r.preferred_time_start.slice(0, 5)} {r.name}
                  </div>
                )
              })}
              {dayRentals.length > 3 && (
                <span className="text-[10px] text-ink-2">+{dayRentals.length - 3} more</span>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-4 mt-4 text-xs text-ink-2">
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-gold/30" /> Pending Review</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-sky-200" /> Approved · Awaiting Payment</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-green/30" /> Paid &amp; Confirmed</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-line-strong" /> Declined</span>
      </div>
    </Card>
  )

  const listView = (
    <Card className="p-6 min-h-[600px] bg-canvas-muted border-dashed">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h3 className="font-display text-xl text-ink">Requests</h3>
        <div className="flex flex-wrap gap-2">
          {(['pending', 'confirmed', 'cancelled', 'all'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors focus-visible:focus-ring active:scale-[0.98] cursor-pointer ${
                filter === f ? 'bg-slate-950 text-white font-bold border-slate-950 shadow-xs' : 'border-line-strong text-slate-800 font-medium hover:border-slate-950'
              }`}
            >
              {f === 'pending' ? 'Pending & Awaiting Payment' : f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {rentals.filter((r) => filter === 'all' || r.status === filter).length === 0 ? (
        <div className="text-center text-ink-2 py-16">
          <CalendarIcon size={48} className="mx-auto mb-4 opacity-50" />
          <p>No {filter === 'all' ? '' : filter + ' '}requests.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {rentals.filter((r) => filter === 'all' || r.status === filter).map((r) => {
            const meta = parseRentalNotes(r.admin_notes)
            const awaitingPay = r.status === 'pending' && Boolean(meta.availabilityApproved && meta.paymentToken)
            const payUrl = meta.paymentToken ? `${SITE_URL}/pay/${meta.paymentToken}` : null
            const waPayMsg = payUrl
              ? `Hi ${r.name}! Your Rhythmzz studio rental slot on ${formatDate(r.preferred_date, 'long')} (${formatTime(r.preferred_time_start)} – ${formatTime(r.preferred_time_end)}) is AVAILABLE. Complete payment of ${formatCurrency(meta.feeAmount || 0)} here to confirm: ${payUrl}`
              : ''

            return (
              <div key={r.id} className="bg-surface rounded-md border border-line-subtle p-4 space-y-3">
                <div className="flex flex-wrap justify-between items-start gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-semibold text-ink">{r.name}</h4>
                    {r.status === 'confirmed' ? (
                      <Badge variant="green">PAID &amp; CONFIRMED</Badge>
                    ) : r.status === 'cancelled' ? (
                      <Badge variant="default">DECLINED</Badge>
                    ) : awaitingPay ? (
                      <Badge variant="blue">
                        SLOT APPROVED · AWAITING PAYMENT ({formatCurrency(meta.feeAmount || 0)})
                      </Badge>
                    ) : (
                      <Badge variant="gold">PENDING REVIEW</Badge>
                    )}
                  </div>
                  <div className="text-xs text-ink-2">Requested {formatDate(r.created_at)}</div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-sm text-ink-2">
                  <div className="flex items-center gap-1">{phoneLinks(r)} <span>{r.phone}</span></div>
                  {r.email && <div className="flex items-center gap-1"><Mail size={12} /> {r.email}</div>}
                  <div className="flex items-center gap-1"><CalendarIcon size={12} /> {formatDate(r.preferred_date, 'long')}</div>
                  <div className="flex items-center gap-1">
                    <Clock size={12} /> {formatTime(r.preferred_time_start)} – {formatTime(r.preferred_time_end)}
                  </div>
                </div>

                {meta.transactionId && (
                  <p className="text-xs font-mono text-emerald-700">
                    Paid {formatCurrency(meta.feeAmount || 0)} · Ref: {meta.transactionId}
                  </p>
                )}

                {results[r.id] && (
                  <div className={`text-xs rounded-md p-2.5 border ${results[r.id].ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
                    <p>{results[r.id].text}</p>
                    {results[r.id].paymentUrl && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => copyLink(results[r.id].paymentUrl!, `res-${r.id}`)}
                        >
                          {copiedId === `res-${r.id}` ? <Check size={12} /> : <Copy size={12} />}
                          {copiedId === `res-${r.id}` ? 'Copied' : 'Copy Payment Link'}
                        </Button>
                        {results[r.id].whatsappDirectUrl && (
                          <a
                            href={results[r.id].whatsappDirectUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 text-white px-2.5 py-1.5 text-xs font-bold hover:bg-emerald-700"
                          >
                            <MessageCircle size={12} /> Send Payment Link via WhatsApp
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {r.status === 'pending' && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      disabled={!!busy[r.id]}
                      onClick={() => openApproveModal(r)}
                    >
                      {awaitingPay ? 'Regenerate / Update Fee Link' : 'Approve Availability & Send Link'}
                    </Button>

                    {payUrl && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => copyLink(payUrl, r.id)}
                        >
                          {copiedId === r.id ? <Check size={12} /> : <Link2 size={12} />}
                          {copiedId === r.id ? 'Link Copied' : 'Copy Pay Link'}
                        </Button>
                        <a
                          href={whatsappDirectLink(r.phone, waPayMsg)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 text-white px-3 py-1.5 text-xs font-bold hover:bg-emerald-700"
                        >
                          <MessageCircle size={12} /> WhatsApp Payment Link
                        </a>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!busy[r.id]}
                          onClick={() => markCashPaidConfirm(r.id)}
                        >
                          Confirm Cash Paid
                        </Button>
                      </>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      className="text-danger hover:bg-danger/10"
                      disabled={!!busy[r.id]}
                      onClick={() => setDeclining(r)}
                    >
                      Decline
                    </Button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )

  return (
    <div className="space-y-6">
      <div className="flex gap-2">
        {(['list', 'month'] as const).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`px-4 py-1.5 rounded-full text-xs font-medium border transition-colors focus-visible:focus-ring active:scale-[0.98] cursor-pointer ${
              view === v ? 'bg-slate-950 text-white font-bold border-slate-950 shadow-xs' : 'border-line-strong text-slate-800 font-medium hover:border-slate-950'
            }`}
          >
            {v === 'month' ? 'Month View' : 'List View'}
          </button>
        ))}
      </div>

      {view === 'month' ? monthGrid : listView}

      <Modal
        isOpen={approving !== null}
        onClose={() => setApproving(null)}
        title="Approve Availability & Generate Payment Link"
        size="sm"
      >
        {approving && (
          <div className="space-y-4">
            <div className="rounded-md bg-canvas-muted p-3 border border-line text-xs text-ink-2 space-y-1">
              <p className="font-semibold text-ink">{approving.name} ({approving.phone})</p>
              <p>
                {formatDate(approving.preferred_date, 'long')} · {formatTime(approving.preferred_time_start)} – {formatTime(approving.preferred_time_end)}
              </p>
              <p className="text-[11px] text-ink-3">
                Booking status stays Pending until the customer completes payment via PhonePe.
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-2 mb-1">Rental Fee (₹)</label>
              <Input
                type="number"
                min={1}
                value={approveAmount}
                onChange={(e) => setApproveAmount(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-2 mb-1">Admin Note (optional)</label>
              <Input
                value={approveNote}
                onChange={(e) => setApproveNote(e.target.value)}
                placeholder="e.g., Main studio AC + sound system included"
              />
            </div>
            <div className="flex gap-3 pt-1">
              <Button
                type="button"
                onClick={submitApproveAvailability}
                disabled={!!busy[approving.id]}
              >
                {busy[approving.id] ? 'Sending...' : 'Approve & Send Payment Link'}
              </Button>
              <Button type="button" variant="outline" onClick={() => setApproving(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmModal
        isOpen={declining !== null}
        onClose={() => setDeclining(null)}
        onConfirm={() => {
          if (declining) {
            const id = declining.id
            setDeclining(null)
            decline(id)
          }
        }}
        busy={declining !== null && !!busy[declining.id]}
        danger
        title="Decline this request?"
        confirmLabel="Decline"
        description={`${declining?.name ?? 'The renter'}'s request for ${declining ? formatDate(declining.preferred_date, 'long') : ''} will be marked declined and they'll be notified on WhatsApp.`}
      />
    </div>
  )
}
