'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Modal } from '@/components/ui/modal'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import {
  deactivateStudent,
  reactivateStudent,
  updateStudent,
  assignStudentBatch,
  deleteStudent,
  enablePortalAccess,
} from '@/actions/students'
import { isAdultProgramme, isKidsProgramme } from '@/lib/students/parent-info'

interface BatchOption {
  id: string
  name: string | null
  days: string[]
  programme: { name: string }
}

interface StudentActionsProps {
  student: {
    id: string
    name: string
    phone: string
    email: string | null
    status: string
    batch_id: string | null
    auth_id: string | null
    parentName?: string
    parentPhone?: string
    parentRelationship?: string
  }
  batches: BatchOption[]
}

export function StudentActions({ student, batches }: StudentActionsProps) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  // Quick inline batch assignment
  const [quickBatchId, setQuickBatchId] = useState(student.batch_id ?? '')

  // Edit form state
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [name, setName] = useState(student.name)
  const [phone, setPhone] = useState(student.phone ?? '')
  const [email, setEmail] = useState(student.email ?? '')
  const [batchId, setBatchId] = useState(student.batch_id ?? '')
  const [status, setStatus] = useState<'active' | 'pending' | 'inactive'>(
    (student.status as 'active' | 'pending' | 'inactive') || 'active',
  )
  const [parentName, setParentName] = useState(student.parentName ?? '')
  const [parentPhone, setParentPhone] = useState(student.parentPhone ?? '')
  const [parentRelationship, setParentRelationship] = useState(student.parentRelationship ?? 'Parent')

  // Deactivate & delete confirmation
  const [isConfirmOpen, setIsConfirmOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [deleteAuthLogin, setDeleteAuthLogin] = useState(true)

  const selectedBatch = batches.find((b) => b.id === batchId)
  const isAdultClass = isAdultProgramme(selectedBatch?.programme, selectedBatch)
  const isKidsClass = isKidsProgramme(selectedBatch?.programme, selectedBatch)

  const batchOptions = batches.map((b) => ({
    value: b.id,
    label: `${b.programme.name} — ${b.name || b.days.join(', ')}`,
  }))

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, okText: string) => {
    setBusy(true)
    setFeedback(null)
    const res = await fn()
    setBusy(false)
    if (res.success) {
      setFeedback({ ok: true, text: okText })
      router.refresh()
    } else {
      setFeedback({ ok: false, text: res.error ?? 'Something went wrong' })
    }
  }

  const saveQuickBatch = () => {
    run(async () => {
      const res = await assignStudentBatch(student.id, quickBatchId || null, true)
      if (res.success) setBatchId(quickBatchId)
      return res
    }, quickBatchId ? 'Batch assigned & student activated' : 'Batch removed')
  }

  const toggleStatus = () => {
    const targetInactive = student.status === 'active'
    run(
      () => (targetInactive ? deactivateStudent(student.id) : reactivateStudent(student.id)),
      targetInactive ? 'Student deactivated' : 'Student reactivated',
    )
    setIsConfirmOpen(false)
  }

  const saveEdit = () => {
    run(async () => {
      const res = await updateStudent(student.id, {
        name,
        phone,
        email,
        batchId: batchId || null,
        status,
        parentName,
        parentPhone,
        parentRelationship,
      })
      if (res.success) {
        setQuickBatchId(batchId)
        setIsEditOpen(false)
      }
      return res
    }, 'Profile updated')
  }

  const confirmDelete = async () => {
    setBusy(true)
    setFeedback(null)
    const res = await deleteStudent(student.id, deleteAuthLogin)
    setBusy(false)
    if (res.success) {
      setIsDeleteOpen(false)
      router.push('/admin/students')
      router.refresh()
    } else {
      setIsDeleteOpen(false)
      setFeedback({ ok: false, text: res.error ?? 'Could not delete student' })
    }
  }

  return (
    <div className="pt-4 border-t border-line-subtle space-y-4">
      {/* Quick Assign Batch */}
      <div className="bg-canvas-muted/80 border border-line rounded-md p-3 space-y-2">
        <p className="text-xs font-bold uppercase tracking-wider text-ink-2">Quick Assign / Change Batch</p>
        <Select
          value={quickBatchId}
          onChange={(e) => setQuickBatchId(e.target.value)}
          placeholder="No batch assigned"
          options={batchOptions}
        />
        <Button
          type="button"
          size="sm"
          className="w-full"
          disabled={busy || quickBatchId === (student.batch_id ?? '')}
          onClick={saveQuickBatch}
        >
          {busy ? 'Saving...' : 'Save Batch Assignment'}
        </Button>
      </div>

      {/* Portal access */}
      {student.auth_id ? (
        <div className="flex items-center justify-between bg-green/10 border border-green/20 rounded-md px-4 py-3">
          <div>
            <p className="text-sm font-medium text-ink">Portal access enabled</p>
            <p className="text-xs text-ink-2">Student can log in with Email OTP or Password</p>
          </div>
          <span className="text-[10px] font-semibold tracking-[2px] text-green-ink">LINKED</span>
        </div>
      ) : (
        <div className="bg-canvas-muted border border-line-strong rounded-md px-4 py-3">
          <p className="text-sm font-medium text-ink mb-1">Portal not enabled</p>
          <p className="text-xs text-ink-2 mb-3">
            Creates the student&apos;s portal login and sends a welcome message.
          </p>
          <Button
            variant="outline"
            className="w-full"
            onClick={() => run(() => enablePortalAccess(student.id), 'Portal enabled — welcome message sent')}
            disabled={busy}
          >
            {busy ? 'Enabling...' : 'Enable Portal Access'}
          </Button>
        </div>
      )}

      <div className="flex gap-2">
        <Button className="w-full" onClick={() => setIsEditOpen(true)}>
          Edit Profile
        </Button>
        <Button
          variant="outline"
          className="w-full text-danger hover:text-danger-deep hover:bg-danger/10"
          onClick={() => {
            if (student.status === 'active') setIsConfirmOpen(true)
            else toggleStatus()
          }}
          disabled={busy}
        >
          {student.status === 'active' ? 'Deactivate' : 'Reactivate'}
        </Button>
      </div>

      <Button
        type="button"
        variant="ghost"
        className="w-full text-danger hover:bg-danger/10 hover:text-danger flex items-center justify-center gap-2 text-xs"
        onClick={() => setIsDeleteOpen(true)}
        disabled={busy}
      >
        <Trash2 size={14} /> Delete Wrong / Test Account
      </Button>

      {feedback && (
        <p className={`mt-2 text-sm ${feedback.ok ? 'text-green-ink' : 'text-danger'}`}>
          {feedback.text}
        </p>
      )}

      <ConfirmModal
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={toggleStatus}
        busy={busy}
        danger
        title="Deactivate student?"
        confirmLabel="Deactivate"
        description={`${student.name} will no longer appear as active and will be freed from their batch. This does not delete their records or portal access.`}
      />

      <Modal
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        title="Delete Student / Test Record?"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-2">
            Permanently remove <span className="font-semibold text-ink">{student.name}</span> from students, batches, attendance, and test fee logs. Confirmed PhonePe gateway order logs remain anonymized for accounting audit.
          </p>
          {student.auth_id && (
            <label className="flex items-start gap-2 text-xs text-ink cursor-pointer bg-canvas-muted p-3 rounded border border-line">
              <input
                type="checkbox"
                checked={deleteAuthLogin}
                onChange={(e) => setDeleteAuthLogin(e.target.checked)}
                className="mt-0.5 rounded border-line"
              />
              <span>
                Also delete linked Portal Login credential (automatically skipped if shared with siblings or staff)
              </span>
            </label>
          )}
          <div className="flex gap-3 pt-1">
            <Button
              type="button"
              onClick={confirmDelete}
              disabled={busy}
              className="bg-danger hover:bg-danger/90 text-white"
            >
              {busy ? 'Deleting...' : 'Delete Permanently'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setIsDeleteOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={isEditOpen} onClose={() => setIsEditOpen(false)} title="Edit Student" size="md">
        <div className="space-y-4">
          <div>
            <label className="block text-sm text-ink-2 mb-1">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="block text-sm text-ink-2 mb-1">
              Phone <span className="text-[11px] text-ink-2">(supports 0, +91, e.g. +91 90529 80859 or 09052980859)</span>
            </label>
            <Input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 90529 80859 or 09052980859"
            />
          </div>
          <div>
            <label className="block text-sm text-ink-2 mb-1">Email</label>
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="student@example.com" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm text-ink-2 mb-1">Batch</label>
              <Select
                value={batchId}
                onChange={(e) => setBatchId(e.target.value)}
                placeholder="No batch"
                options={batchOptions}
              />
            </div>
            <div>
              <label className="block text-sm text-ink-2 mb-1">Account Status</label>
              <Select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'pending' | 'inactive')}
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'pending', label: 'Pending' },
                  { value: 'inactive', label: 'Inactive' },
                ]}
              />
            </div>
          </div>

          {!isAdultClass && (
            <div className="p-3.5 bg-canvas-muted/60 rounded-md border border-line space-y-3">
              <span className="text-[11px] font-mono uppercase tracking-wider text-bl font-bold block">
                {isKidsClass
                  ? 'Parent / Guardian Details (Mandatory for Kids)'
                  : 'Parent / Guardian Details (Optional for Adults)'}
              </span>
              <div>
                <label className="block text-xs text-ink-2 mb-1">Parent / Guardian Full Name</label>
                <Input
                  value={parentName}
                  onChange={(e) => setParentName(e.target.value)}
                  placeholder="e.g. Rajesh Sharma"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs text-ink-2">
                    {isKidsClass ? 'Parent Phone (10 digits) *' : 'Parent Phone (10 digits)'}
                  </label>
                  {phone && (
                    <button
                      type="button"
                      onClick={() => setParentPhone(phone.replace(/\D/g, '').slice(0, 10))}
                      className="text-[11px] font-semibold text-bl hover:underline cursor-pointer"
                    >
                      Same as student phone
                    </button>
                  )}
                </div>
                <Input
                  value={parentPhone}
                  onChange={(e) => setParentPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="e.g. 9876543210"
                  inputMode="numeric"
                />
              </div>
              <div>
                <label className="block text-xs text-ink-2 mb-1">Relationship to Student</label>
                <Input
                  value={parentRelationship}
                  onChange={(e) => setParentRelationship(e.target.value)}
                  placeholder="e.g. Mother, Father, Guardian"
                />
              </div>
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <Button onClick={saveEdit} disabled={busy}>
              {busy ? 'Saving...' : 'Save Changes'}
            </Button>
            <Button variant="outline" onClick={() => setIsEditOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
