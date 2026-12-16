'use client'

import { useState } from 'react'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Select } from '@/components/ui/select'
import { Mail, Phone, MessageCircle, ExternalLink, Video } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { updateEnquiryStatus } from '@/actions/enquiries'
import { formatDate, telLink } from '@/lib/utils/format'

interface Enquiry {
  id: string
  name: string
  phone: string
  email: string | null
  message: string
  source: string | null
  status: string
  created_at: string
}

const STATUS_BADGE: Record<string, { variant: 'gold' | 'green' | 'default'; label: string }> = {
  new: { variant: 'gold', label: 'NEW' },
  contacted: { variant: 'green', label: 'CONTACTED' },
  closed: { variant: 'default', label: 'CLOSED' },
}

const SOURCE_LABELS: Record<string, string> = {
  teach_with_us: 'Trainer Application',
  contact_form: 'Contact Form',
  trial: 'Free Trial',
  enrol: 'Enrolment Lead',
  waitlist: 'Batch Waitlist',
}

function extractDemoLink(message: string): string | null {
  const lineMatch = message.match(/Demo\s*\/\s*(?:Audition\s*)?Link:\s*(.+)/i)
  const raw = lineMatch?.[1]?.trim()
  if (!raw) {
    const urlMatch = message.match(/https?:\/\/[^\s]+/i)
    return urlMatch ? urlMatch[0] : null
  }
  if (/^https?:\/\//i.test(raw)) return raw
  if (raw.startsWith('@')) return `https://instagram.com/${raw.slice(1)}`
  if (raw.includes('.')) return `https://${raw}`
  return `https://instagram.com/${raw}`
}

export function EnquiryList({
  initialEnquiries,
  defaultSourceFilter = 'all',
  hideSourceFilter = false,
}: {
  initialEnquiries: Enquiry[]
  defaultSourceFilter?: string
  hideSourceFilter?: boolean
}) {
  const router = useRouter()
  const [filter, setFilter] = useState<'new' | 'contacted' | 'closed' | 'all'>('all')
  const [sourceFilter, setSourceFilter] = useState<string>(defaultSourceFilter)
  const [busy, setBusy] = useState<Record<string, boolean>>({})

  const enquiries = (initialEnquiries || []).filter((e) => {
    if (filter !== 'all' && e.status !== filter) return false
    if (sourceFilter !== 'all' && e.source !== sourceFilter) return false
    return true
  })

  const setStatus = async (id: string, status: string) => {
    setBusy((b) => ({ ...b, [id]: true }))
    await updateEnquiryStatus(id, status)
    setBusy((b) => ({ ...b, [id]: false }))
    router.refresh()
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(['all', 'new', 'contacted', 'closed'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-4 py-1.5 rounded-full text-xs font-medium border transition-colors focus-visible:focus-ring active:scale-[0.98] cursor-pointer ${
                filter === f
                  ? 'bg-slate-950 text-white font-bold border-slate-950 shadow-xs'
                  : 'border-line-strong text-slate-800 font-medium hover:border-slate-950'
              }`}
            >
              {f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>

        {!hideSourceFilter && (
          <Select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All Sources' },
              { value: 'teach_with_us', label: 'Trainer Applications' },
              { value: 'contact_form', label: 'Contact Form' },
              { value: 'trial', label: 'Free Trial Requests' },
              { value: 'enrol', label: 'Enrolment Leads' },
              { value: 'waitlist', label: 'Batch Waitlist' },
            ]}
          />
        )}
      </div>

      {enquiries.length === 0 ? (
        <Card className="p-12 text-center text-ink-2 text-sm">
          No entries{filter !== 'all' ? ` with status "${filter}"` : ''} yet.
        </Card>
      ) : (
        enquiries.map((e) => {
          const badge = STATUS_BADGE[e.status] ?? STATUS_BADGE.new
          const isTrainer = e.source === 'teach_with_us'
          const demoUrl = isTrainer ? extractDemoLink(e.message) : null
          const sourceLabel = (e.source && SOURCE_LABELS[e.source]) || e.source || 'Enquiry'

          return (
            <Card key={e.id} className="p-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-medium text-ink">{e.name}</h4>
                    <Badge variant={badge.variant} className="text-[10px]">
                      {badge.label}
                    </Badge>
                    <Badge variant={isTrainer ? 'blue' : 'outline'} className="text-[10px]">
                      {sourceLabel.toUpperCase()}
                    </Badge>
                  </div>
                  <p className="text-xs text-ink-2 mt-0.5">{formatDate(e.created_at, 'long')}</p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-ink-2">Mark as:</span>
                  <Select
                    value={e.status}
                    onChange={(ev) => setStatus(e.id, ev.target.value)}
                    options={[
                      { label: 'New', value: 'new' },
                      { label: 'Contacted', value: 'contacted' },
                      { label: 'Closed', value: 'closed' },
                    ]}
                  />
                  {busy[e.id] && <span className="text-ink-2 text-[10px]">saving…</span>}
                </div>
              </div>

              <p className="text-sm text-ink/80 leading-relaxed mb-3 whitespace-pre-wrap">{e.message}</p>

              <div className="flex flex-wrap items-center gap-4 text-sm text-ink-2">
                <a
                  href={telLink(e.phone)}
                  className="flex items-center gap-1.5 hover:text-ink transition-colors focus-visible:focus-ring active:scale-[0.98]"
                >
                  <Phone size={13} /> {e.phone}
                </a>
                {e.email && (
                  <a
                    href={`mailto:${e.email}`}
                    className="flex items-center gap-1.5 hover:text-ink transition-colors focus-visible:focus-ring active:scale-[0.98]"
                  >
                    <Mail size={13} /> {e.email}
                  </a>
                )}
                <a
                  href={`https://wa.me/91${e.phone.replace(/\D/g, '').replace(/^91/, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 text-green-ink hover:underline focus-visible:focus-ring active:scale-[0.98]"
                >
                  <MessageCircle size={13} /> WhatsApp
                </a>
                {demoUrl && (
                  <a
                    href={demoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md bg-sky-50 border border-sky-300 px-2.5 py-1 text-xs font-bold text-sky-900 hover:bg-sky-100"
                  >
                    <Video size={13} /> Watch Demo / Audition <ExternalLink size={11} />
                  </a>
                )}
              </div>
            </Card>
          )
        })
      )}
    </div>
  )
}
