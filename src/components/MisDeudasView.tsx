import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  History,
  Landmark,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'
import {
  createId,
  EMPTY_BANK_DETAILS,
  normalizeName,
  storageService,
} from '../services/storage'
import type { BankDetails, CreditorBankMap, DebtorEntry, MyDebtEntry } from '../types/models'
import { formatCLP, formatCLPNumber, parseCLP } from '../utils/currency'
import { isInstallmentDebt } from '../utils/installments'
import type { ReceiptSharePayload } from '../utils/receiptImage'
import { buildSettleUpDirectory } from '../utils/settleUp'
import {
  buildPaymentNoticeMessage,
  copyToClipboard,
  formatCreditorBankCopyText,
} from '../utils/whatsapp'
import { CowMascot } from './CowMascot'
import { PonerseAlDiaView } from './PonerseAlDiaView'
import { ShareReceiptModal } from './ShareReceiptModal'

type PanelTab = 'pending' | 'history'
type SourceFilter = 'all' | 'splits' | 'manual'
type SortOption = 'amount' | 'recent' | 'due' | 'name'

interface CreditorProfile {
  personKey: string
  personName: string
  colorIndex: number
  pendingAmount: number
  pendingCount: number
  totalRecords: number
}

interface CreditorGroup {
  personKey: string
  personName: string
  colorIndex: number
  debts: MyDebtEntry[]
  totalPending: number
  latestCreatedAt: number
  earliestDueISO?: string
}

interface DisambiguationCandidate {
  personKey: string
  personName: string
  colorIndex: number
  pendingAmount: number
  pendingCount: number
}

interface MisDeudasViewProps {
  myDebts: MyDebtEntry[]
  debtors: DebtorEntry[]
  selectedPersonKey: string | null
  onSelectPersonKey: (
    key: string | null,
    mode?: 'push' | 'back' | 'silentPop' | 'replace'
  ) => void
  onMyDebtsChange: (next: MyDebtEntry[]) => void
  onDebtorsChange: (next: DebtorEntry[]) => void
  showSettleUp: boolean
  onOpenSettleUp: () => void
  onCloseSettleUp: () => void
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

function formatDateBadge(dateISO?: string): string {
  if (!dateISO) return ''
  try {
    const normalized = dateISO.length === 10 ? `${dateISO}T12:00:00` : dateISO
    return new Intl.DateTimeFormat('es-CL', {
      day: 'numeric',
      month: 'short',
    }).format(new Date(normalized))
  } catch {
    return ''
  }
}

function getDueState(dueDateISO?: string): { label: string; tone: 'overdue' | 'soon' | 'normal' } | null {
  if (!dueDateISO) return null
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const target = new Date(`${dueDateISO}T00:00:00`)
  if (Number.isNaN(target.getTime())) return null

  const diffDays = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
  if (diffDays < 0) return { label: `Venció ${formatDateBadge(dueDateISO)}`, tone: 'overdue' }
  if (diffDays === 0) return { label: 'Vence hoy', tone: 'soon' }
  if (diffDays === 1) return { label: 'Vence mañana', tone: 'soon' }
  if (diffDays <= 3) return { label: `Vence ${formatDateBadge(dueDateISO)}`, tone: 'soon' }
  return { label: `Vence ${formatDateBadge(dueDateISO)}`, tone: 'normal' }
}

function hasAnyBankField(d?: BankDetails): boolean {
  if (!d) return false
  return Boolean(
    d.holderName.trim() ||
      d.rut.trim() ||
      d.bank.trim() ||
      d.accountType.trim() ||
      d.accountNumber.trim() ||
      d.email.trim()
  )
}

export function MisDeudasView({
  myDebts,
  debtors,
  selectedPersonKey,
  onSelectPersonKey,
  onMyDebtsChange,
  onDebtorsChange,
  showSettleUp,
  onOpenSettleUp,
  onCloseSettleUp,
}: MisDeudasViewProps) {
  const [panelTab, setPanelTab] = useState<PanelTab>('pending')
  const [searchQuery, setSearchQuery] = useState('')
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('amount')
  const [showSearch, setShowSearch] = useState(false)
  const [showFiltersPopover, setShowFiltersPopover] = useState(false)

  const crossedPeopleCount = useMemo(
    () => buildSettleUpDirectory(debtors, myDebts).filter((p) => p.hasBothSides).length,
    [debtors, myDebts]
  )

  // Collapsible "Nueva deuda" drawer
  const [showAddForm, setShowAddForm] = useState(false)
  const [formName, setFormName] = useState('')
  const [selectedExistingKey, setSelectedExistingKey] = useState<string | null>(null)
  const [formAmount, setFormAmount] = useState(0)
  const [formReason, setFormReason] = useState('')
  const [formDueDate, setFormDueDate] = useState('')
  const [formNote, setFormNote] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [disambiguation, setDisambiguation] = useState<DisambiguationCandidate[] | null>(null)

  // Detail view partial payment & inline edit state
  const [partialDebtId, setPartialDebtId] = useState<string | null>(null)
  const [partialAmount, setPartialAmount] = useState(0)
  const [editingPersonName, setEditingPersonName] = useState(false)
  const [personNameDraft, setPersonNameDraft] = useState('')
  const [editingDebtId, setEditingDebtId] = useState<string | null>(null)
  const [editDebtReason, setEditDebtReason] = useState('')
  const [editDebtAmount, setEditDebtAmount] = useState(0)
  const [editDebtDueDate, setEditDebtDueDate] = useState('')
  const [editDebtNote, setEditDebtNote] = useState('')

  // Floating smooth toast
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)
  const [toastVisible, setToastVisible] = useState(false)
  const toastHideTimerRef = useRef<number | null>(null)
  const toastClearTimerRef = useRef<number | null>(null)

  // Per-creditor bank details (saved locally to copy quickly when transferring)
  const [creditorBanks, setCreditorBanks] = useState<CreditorBankMap>(() =>
    storageService.getCreditorBanks()
  )
  const [bankModalPerson, setBankModalPerson] = useState<{
    personKey: string
    personName: string
  } | null>(null)
  const [bankDraft, setBankDraft] = useState<BankDetails>(EMPTY_BANK_DETAILS)
  const [shareTarget, setShareTarget] = useState<{
    title: string
    payload: ReceiptSharePayload
    whatsappText: string
  } | null>(null)

  useEffect(() => {
    setPartialDebtId(null)
    setEditingPersonName(false)
    setEditingDebtId(null)
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [selectedPersonKey])

  useEffect(() => {
    return () => {
      if (toastHideTimerRef.current !== null) window.clearTimeout(toastHideTimerRef.current)
      if (toastClearTimerRef.current !== null) window.clearTimeout(toastClearTimerRef.current)
    }
  }, [])

  function showToast(msg: string) {
    if (toastHideTimerRef.current !== null) window.clearTimeout(toastHideTimerRef.current)
    if (toastClearTimerRef.current !== null) window.clearTimeout(toastClearTimerRef.current)
    setFeedbackToast(msg)
    window.requestAnimationFrame(() => setToastVisible(true))
    toastHideTimerRef.current = window.setTimeout(() => {
      setToastVisible(false)
    }, 2200)
    toastClearTimerRef.current = window.setTimeout(() => {
      setFeedbackToast(null)
    }, 2600)
  }

  const allProfiles = useMemo<CreditorProfile[]>(() => {
    const map = new Map<string, CreditorProfile>()
    for (const entry of myDebts) {
      const existing = map.get(entry.personKey)
      const rem = entry.status === 'paid' ? 0 : Math.max(0, entry.amount - entry.paidAmount)
      if (!existing) {
        map.set(entry.personKey, {
          personKey: entry.personKey,
          personName: entry.personName,
          colorIndex: entry.colorIndex,
          pendingAmount: rem,
          pendingCount: entry.status === 'paid' ? 0 : 1,
          totalRecords: 1,
        })
      } else {
        existing.pendingAmount += rem
        existing.pendingCount += entry.status === 'paid' ? 0 : 1
        existing.totalRecords += 1
      }
    }
    return Array.from(map.values())
  }, [myDebts])

  const pendingEntries = useMemo(
    () => myDebts.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0),
    [myDebts]
  )

  const paidEntries = useMemo(
    () =>
      myDebts
        .filter((d) => d.status === 'paid')
        .sort((a, b) => {
          const tA = a.paidAtISO ? new Date(a.paidAtISO).getTime() : a.createdAt
          const tB = b.paidAtISO ? new Date(b.paidAtISO).getTime() : b.createdAt
          return tB - tA
        }),
    [myDebts]
  )

  const totalPendingAll = useMemo(
    () => pendingEntries.reduce((acc, d) => acc + Math.max(0, d.amount - d.paidAmount), 0),
    [pendingEntries]
  )

  const pendingPeopleCount = useMemo(
    () => new Set(pendingEntries.map((d) => d.personKey)).size,
    [pendingEntries]
  )

  const hasActiveFilters = sourceFilter !== 'all' || sortBy !== 'amount'

  // Group pending debts by personKey, applying search + source filter + sort
  const filteredGroups = useMemo<CreditorGroup[]>(() => {
    const q = normalizeName(searchQuery)

    const matchingEntries = pendingEntries.filter((entry) => {
      if (sourceFilter === 'splits' && entry.source === 'manual') return false
      if (sourceFilter === 'manual' && entry.source !== 'manual') return false
      if (!q) return true
      const haystack = normalizeName(
        `${entry.personName} ${entry.eventName} ${entry.note ?? ''} ${entry.itemsSummary.join(' ')}`
      )
      return haystack.includes(q)
    })

    const map = new Map<string, CreditorGroup>()
    for (const entry of matchingEntries) {
      const rem = Math.max(0, entry.amount - entry.paidAmount)
      const existing = map.get(entry.personKey)
      if (!existing) {
        map.set(entry.personKey, {
          personKey: entry.personKey,
          personName: entry.personName,
          colorIndex: entry.colorIndex,
          debts: [entry],
          totalPending: rem,
          latestCreatedAt: entry.createdAt,
          earliestDueISO: entry.dueDateISO,
        })
      } else {
        existing.debts.push(entry)
        existing.totalPending += rem
        existing.latestCreatedAt = Math.max(existing.latestCreatedAt, entry.createdAt)
        if (
          entry.dueDateISO &&
          (!existing.earliestDueISO || entry.dueDateISO < existing.earliestDueISO)
        ) {
          existing.earliestDueISO = entry.dueDateISO
        }
      }
    }

    const groups = Array.from(map.values())
    if (sortBy === 'amount') {
      groups.sort((a, b) => b.totalPending - a.totalPending)
    } else if (sortBy === 'recent') {
      groups.sort((a, b) => b.latestCreatedAt - a.latestCreatedAt)
    } else if (sortBy === 'due') {
      groups.sort((a, b) => {
        if (a.earliestDueISO && b.earliestDueISO) {
          return a.earliestDueISO.localeCompare(b.earliestDueISO)
        }
        if (a.earliestDueISO) return -1
        if (b.earliestDueISO) return 1
        return b.totalPending - a.totalPending
      })
    } else {
      groups.sort((a, b) => a.personName.localeCompare(b.personName, 'es-CL'))
    }
    return groups
  }, [pendingEntries, searchQuery, sourceFilter, sortBy])

  const filteredHistory = useMemo(() => {
    const q = normalizeName(searchQuery)
    return paidEntries.filter((entry) => {
      if (sourceFilter === 'splits' && entry.source === 'manual') return false
      if (sourceFilter === 'manual' && entry.source !== 'manual') return false
      if (!q) return true
      const haystack = normalizeName(
        `${entry.personName} ${entry.eventName} ${entry.note ?? ''} ${entry.itemsSummary.join(' ')}`
      )
      return haystack.includes(q)
    })
  }, [paidEntries, searchQuery, sourceFilter])

  const activePersonGroup = useMemo<CreditorGroup | null>(() => {
    if (!selectedPersonKey) return null
    const personDebts = pendingEntries
      .filter((d) => d.personKey === selectedPersonKey)
      .sort((a, b) => b.createdAt - a.createdAt)
    if (personDebts.length === 0) return null

    let earliestDueISO: string | undefined
    for (const d of personDebts) {
      if (d.dueDateISO && (!earliestDueISO || d.dueDateISO < earliestDueISO)) {
        earliestDueISO = d.dueDateISO
      }
    }

    return {
      personKey: selectedPersonKey,
      personName: personDebts[0].personName,
      colorIndex: personDebts[0].colorIndex,
      debts: personDebts,
      totalPending: personDebts.reduce((acc, d) => acc + Math.max(0, d.amount - d.paidAmount), 0),
      latestCreatedAt: personDebts[0].createdAt,
      earliestDueISO,
    }
  }, [selectedPersonKey, pendingEntries])

  const nameSuggestions = useMemo(() => {
    if (allProfiles.length === 0) return []
    const q = normalizeName(formName)
    if (!q) return allProfiles.slice(0, 5)
    return allProfiles.filter((p) => normalizeName(p.personName).includes(q)).slice(0, 5)
  }, [allProfiles, formName])

  // ---- Add manual debt (with smart duplicate/same-person check) ----
  function resetAddForm() {
    setFormName('')
    setSelectedExistingKey(null)
    setFormAmount(0)
    setFormReason('')
    setFormDueDate('')
    setFormNote('')
    setFormError(null)
    setDisambiguation(null)
  }

  function commitManualDebt(targetKey: string, targetName: string, targetColorIndex: number) {
    const newEntry: MyDebtEntry = {
      id: createId('mydebt'),
      personKey: targetKey,
      personName: targetName,
      colorIndex: targetColorIndex,
      source: 'manual',
      eventName: formReason.trim() || 'Préstamo / compra',
      amount: formAmount,
      paidAmount: 0,
      status: 'pending',
      itemsSummary: [],
      dueDateISO: formDueDate.trim() || undefined,
      note: formNote.trim() || undefined,
      dateISO: new Date().toISOString(),
      createdAt: Date.now(),
    }

    onMyDebtsChange([newEntry, ...myDebts])
    resetAddForm()
    setShowAddForm(false)
    setPanelTab('pending')
    showToast(`Agregada con ${newEntry.personName} · ${formatCLP(newEntry.amount)}`)
  }

  function findSimilarProfiles(rawName: string): DisambiguationCandidate[] {
    const norm = normalizeName(rawName)
    if (!norm) return []
    const firstToken = norm.split(' ')[0]

    return allProfiles
      .filter((profile) => {
        const pNorm = normalizeName(profile.personName)
        const pFirst = pNorm.split(' ')[0]
        if (pNorm === norm) return true
        if (firstToken.length >= 3 && pFirst === firstToken) return true
        if (norm.length >= 3 && (pNorm.startsWith(norm) || norm.startsWith(pNorm))) return true
        return false
      })
      .map((p) => ({
        personKey: p.personKey,
        personName: p.personName,
        colorIndex: p.colorIndex,
        pendingAmount: p.pendingAmount,
        pendingCount: p.pendingCount,
      }))
  }

  function handleSubmitNewDebt(e: React.FormEvent) {
    e.preventDefault()
    const cleanName = formName.trim()
    if (!cleanName) {
      setFormError('Ingresa a quién le debes (idealmente nombre y apellido).')
      return
    }
    if (formAmount <= 0) {
      setFormError('Ingresa un monto mayor a $0.')
      return
    }
    if (!formReason.trim()) {
      setFormError('Ingresa el motivo (ej: Préstamo, Entradas, Asado…).')
      return
    }

    if (selectedExistingKey) {
      const profile = allProfiles.find((p) => p.personKey === selectedExistingKey)
      if (profile) {
        commitManualDebt(profile.personKey, profile.personName, profile.colorIndex)
        return
      }
    }

    const matches = findSimilarProfiles(cleanName)
    if (matches.length > 0) {
      setDisambiguation(matches)
      setFormError(null)
      return
    }

    const nextColor = allProfiles.length % 8
    commitManualDebt(createId('pk'), cleanName, nextColor)
  }

  // ---- Payment actions ----
  function markDebtsAsPaid(ids: string[]) {
    if (ids.length === 0) return
    const idSet = new Set(ids)
    const nowISO = new Date().toISOString()
    const next = myDebts.map((entry) =>
      idSet.has(entry.id)
        ? {
            ...entry,
            paidAmount: entry.amount,
            status: 'paid' as const,
            paidAtISO: nowISO,
          }
        : entry
    )
    onMyDebtsChange(next)
    setPartialDebtId(null)

    if (selectedPersonKey) {
      const stillPending = next.some(
        (d) => d.personKey === selectedPersonKey && d.status !== 'paid' && d.amount - d.paidAmount > 0
      )
      if (!stillPending) {
        onSelectPersonKey(null, 'silentPop')
      }
    }

    showToast(ids.length === 1 ? 'Pagada · movida al historial' : `${ids.length} deudas pagadas`)
  }

  function handleSavePartialPayment(entry: MyDebtEntry) {
    if (partialAmount <= 0) return
    const nextPaid = Math.min(entry.amount, entry.paidAmount + partialAmount)
    const isNowPaid = nextPaid >= entry.amount
    const nowISO = new Date().toISOString()

    const next = myDebts.map((d) =>
      d.id === entry.id
        ? {
            ...d,
            paidAmount: nextPaid,
            status: isNowPaid ? ('paid' as const) : ('partial' as const),
            paidAtISO: isNowPaid ? nowISO : d.paidAtISO,
          }
        : d
    )
    onMyDebtsChange(next)
    setPartialDebtId(null)
    setPartialAmount(0)

    if (isNowPaid && selectedPersonKey) {
      const stillPending = next.some(
        (d) => d.personKey === selectedPersonKey && d.status !== 'paid' && d.amount - d.paidAmount > 0
      )
      if (!stillPending) onSelectPersonKey(null, 'silentPop')
    }

    showToast(isNowPaid ? 'Saldo completado' : `Abono ${formatCLP(partialAmount)} aplicado`)
  }

  function handleRestoreToPending(id: string) {
    const next = myDebts.map((entry) =>
      entry.id === id
        ? {
            ...entry,
            paidAmount: 0,
            status: 'pending' as const,
            paidAtISO: undefined,
          }
        : entry
    )
    onMyDebtsChange(next)
    showToast('Devuelta a pendientes')
  }

  function handleDeleteEntry(id: string) {
    const next = myDebts.filter((entry) => entry.id !== id)
    onMyDebtsChange(next)
    if (selectedPersonKey) {
      const stillPending = next.some(
        (d) => d.personKey === selectedPersonKey && d.status !== 'paid'
      )
      if (!stillPending) onSelectPersonKey(null, 'silentPop')
    }
  }

  function handleOpenAddForPerson(group: CreditorGroup) {
    onSelectPersonKey(null, 'silentPop')
    setPanelTab('pending')
    setShowAddForm(true)
    setFormName(group.personName)
    setSelectedExistingKey(group.personKey)
    setFormAmount(0)
    setFormReason('')
    setFormDueDate('')
    setFormNote('')
    setFormError(null)
    setDisambiguation(null)
  }

  function handleOpenCreditorBankModal(personKey: string, personName: string) {
    const existing = creditorBanks[personKey]
    setBankDraft(
      existing ? { ...EMPTY_BANK_DETAILS, ...existing } : { ...EMPTY_BANK_DETAILS, holderName: personName }
    )
    setBankModalPerson({ personKey, personName })
  }

  function handleSaveCreditorBank(e: React.FormEvent) {
    e.preventDefault()
    if (!bankModalPerson) return
    storageService.saveCreditorBank(bankModalPerson.personKey, bankDraft)
    setCreditorBanks((prev) => ({ ...prev, [bankModalPerson.personKey]: bankDraft }))
    setBankModalPerson(null)
    showToast('Datos guardados')
  }

  async function handleCopyCreditorBank(details: BankDetails) {
    const text = formatCreditorBankCopyText(details)
    if (!text) return
    const ok = await copyToClipboard(text)
    showToast(ok ? 'Datos copiados' : 'No se pudo copiar')
  }

  function renderCreditorBankModal() {
    if (!bankModalPerson) return null
    const canCopy = hasAnyBankField(bankDraft)

    return (
      <div
        className="modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label={`Datos para transferir a ${bankModalPerson.personName}`}
        onClick={() => setBankModalPerson(null)}
      >
        <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <span className="section-title">Datos de {bankModalPerson.personName}</span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setBankModalPerson(null)}
            >
              Cerrar
            </button>
          </div>
          <form className="bank-modal-form" onSubmit={handleSaveCreditorBank}>
            <p className="payer-hint">
              Guarda los datos bancarios de esta persona para copiarlos rápido cuando le transfieras.
            </p>
            <input
              type="text"
              className="field-input"
              placeholder="Nombre titular"
              value={bankDraft.holderName}
              onChange={(e) => setBankDraft({ ...bankDraft, holderName: e.target.value })}
            />
            <input
              type="text"
              className="field-input"
              placeholder="RUT (ej: 12.345.678-9)"
              value={bankDraft.rut}
              onChange={(e) => setBankDraft({ ...bankDraft, rut: e.target.value })}
            />
            <input
              type="text"
              className="field-input"
              placeholder="Banco (ej: BancoEstado, Santander…)"
              value={bankDraft.bank}
              onChange={(e) => setBankDraft({ ...bankDraft, bank: e.target.value })}
            />
            <div className="expense-editor-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <input
                type="text"
                className="field-input"
                placeholder="Tipo (CuentaRUT, Cta Cte…)"
                value={bankDraft.accountType}
                onChange={(e) => setBankDraft({ ...bankDraft, accountType: e.target.value })}
              />
              <input
                type="text"
                className="field-input"
                placeholder="N° de cuenta"
                value={bankDraft.accountNumber}
                onChange={(e) => setBankDraft({ ...bankDraft, accountNumber: e.target.value })}
              />
            </div>
            <input
              type="email"
              className="field-input"
              placeholder="Correo (opcional)"
              value={bankDraft.email}
              onChange={(e) => setBankDraft({ ...bankDraft, email: e.target.value })}
            />

            <div className="action-pair" style={{ marginTop: 4 }}>
              <button type="submit" className="btn btn-primary btn-sm" style={{ minHeight: 44 }}>
                <Check size={15} />
                Guardar
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ minHeight: 44 }}
                disabled={!canCopy}
                onClick={async () => {
                  if (!bankModalPerson) return
                  storageService.saveCreditorBank(bankModalPerson.personKey, bankDraft)
                  setCreditorBanks((prev) => ({
                    ...prev,
                    [bankModalPerson.personKey]: bankDraft,
                  }))
                  await handleCopyCreditorBank(bankDraft)
                }}
              >
                <Copy size={15} />
                Copiar datos
              </button>
            </div>
          </form>
        </div>
      </div>
    )
  }

  function handleSavePersonName(group: CreditorGroup) {
    const clean = personNameDraft.trim()
    if (!clean) return
    const normNew = normalizeName(clean)
    const matchingOther = allProfiles.find(
      (p) => p.personKey !== group.personKey && normalizeName(p.personName) === normNew
    )
    const targetKey = matchingOther ? matchingOther.personKey : group.personKey
    const targetColor = matchingOther ? matchingOther.colorIndex : group.colorIndex

    const next = myDebts.map((entry) =>
      entry.personKey === group.personKey
        ? {
            ...entry,
            personKey: targetKey,
            personName: clean,
            colorIndex: targetColor,
          }
        : entry
    )

    if (matchingOther && creditorBanks[group.personKey] && !creditorBanks[targetKey]) {
      storageService.saveCreditorBank(targetKey, creditorBanks[group.personKey])
      setCreditorBanks((prev) => ({ ...prev, [targetKey]: prev[group.personKey] }))
    }

    onMyDebtsChange(next)
    onSelectPersonKey(targetKey, 'replace')
    setEditingPersonName(false)
    showToast(matchingOther ? `Unificado con ${clean}` : 'Nombre actualizado')
  }

  function handleStartEditDebt(debt: MyDebtEntry) {
    if (editingDebtId === debt.id) {
      setEditingDebtId(null)
      return
    }
    setPartialDebtId(null)
    setPartialAmount(0)
    setEditingDebtId(debt.id)
    setEditDebtReason(debt.eventName)
    setEditDebtAmount(debt.amount)
    setEditDebtDueDate(debt.dueDateISO ?? '')
    setEditDebtNote(debt.note ?? '')
  }

  function handleSaveDebtEdit(debt: MyDebtEntry) {
    const cleanReason = editDebtReason.trim()
    if (!cleanReason || editDebtAmount <= 0) return
    const nextPaid = Math.min(debt.paidAmount, editDebtAmount)
    const isNowPaid = nextPaid >= editDebtAmount
    const nowISO = new Date().toISOString()

    const next = myDebts.map((d) =>
      d.id === debt.id
        ? {
            ...d,
            eventName: cleanReason,
            amount: editDebtAmount,
            paidAmount: nextPaid,
            status: isNowPaid
              ? ('paid' as const)
              : nextPaid > 0
                ? ('partial' as const)
                : ('pending' as const),
            paidAtISO: isNowPaid ? (d.paidAtISO ?? nowISO) : undefined,
            dueDateISO: editDebtDueDate.trim() || undefined,
            note: editDebtNote.trim() || undefined,
          }
        : d
    )
    onMyDebtsChange(next)
    setEditingDebtId(null)

    if (isNowPaid && selectedPersonKey) {
      const stillPending = next.some(
        (d) => d.personKey === selectedPersonKey && d.status !== 'paid' && d.amount - d.paidAmount > 0
      )
      if (!stillPending) onSelectPersonKey(null, 'silentPop')
    }

    showToast('Deuda actualizada')
  }

  function handleSettleUpMarkPaid(params: {
    personName: string
    debtorIds: string[]
    myDebtIds: string[]
  }) {
    const nowISO = new Date().toISOString()

    if (params.debtorIds.length > 0) {
      const idSet = new Set(params.debtorIds)
      const nextDebtors = debtors.map((entry) => {
        if (!idSet.has(entry.id)) return entry
        const totalInstallments = isInstallmentDebt(entry) ? entry.installmentsTotal : undefined
        return {
          ...entry,
          paidAmount: entry.amount,
          status: 'paid' as const,
          paidAtISO: nowISO,
          ...(totalInstallments
            ? { installmentsPaid: Array.from({ length: totalInstallments }, (_, i) => i + 1) }
            : {}),
        }
      })
      onDebtorsChange(nextDebtors)
    }

    if (params.myDebtIds.length > 0) {
      const idSet = new Set(params.myDebtIds)
      const nextMyDebts = myDebts.map((entry) =>
        idSet.has(entry.id)
          ? {
              ...entry,
              paidAmount: entry.amount,
              status: 'paid' as const,
              paidAtISO: nowISO,
            }
          : entry
      )
      onMyDebtsChange(nextMyDebts)
    }

    showToast(`¡Cuentas al día con ${params.personName}!`)
  }

  // ========================================================================
  // PONERSE AL DÍA VIEW (Cross-balance between Deudores and Mis deudas)
  // ========================================================================
  if (showSettleUp) {
    return (
      <>
        <PonerseAlDiaView
          debtors={debtors}
          myDebts={myDebts}
          onBack={onCloseSettleUp}
          onSettleAll={handleSettleUpMarkPaid}
        />

        {feedbackToast && (
          <div className={`floating-toast ${toastVisible ? 'is-visible' : ''}`} role="status">
            <Check size={14} strokeWidth={2.8} />
            <span>{feedbackToast}</span>
          </div>
        )}
      </>
    )
  }

  // ========================================================================
  // PERSON DETAIL VIEW (Simplified & Clean — mirror of Deudores)
  // ========================================================================
  if (activePersonGroup) {
    const paymentNotice = buildPaymentNoticeMessage({
      personName: activePersonGroup.personName,
      debts: activePersonGroup.debts,
    })
    const savedBank = creditorBanks[activePersonGroup.personKey]
    const hasSavedBank = hasAnyBankField(savedBank)
    const bankSummary = hasSavedBank
      ? [savedBank.bank.trim(), savedBank.accountType.trim() || savedBank.accountNumber.trim()]
          .filter(Boolean)
          .join(' · ') || savedBank.rut.trim() || 'Datos guardados'
      : ''

    return (
      <>
        <div className="step-nav-bar">
          <button
            type="button"
            className="back-link"
            onClick={() => {
              onSelectPersonKey(null, 'back')
              setPartialDebtId(null)
              setEditingPersonName(false)
              setEditingDebtId(null)
            }}
          >
            <ArrowLeft size={17} />
            Volver
          </button>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => handleOpenAddForPerson(activePersonGroup)}
          >
            <Plus size={14} />
            Sumar deuda
          </button>
        </div>

        {/* Clean Header: Name + Total on the right, compact Avisar pago & Pagar todo, slim bank strip */}
        <section className="hero-summary">
          <div className="person-share-head">
            <div className="person-share-identity" style={{ flex: 1, minWidth: 0 }}>
              <span
                className={`person-avatar person-avatar-lg avatar-c${activePersonGroup.colorIndex}`}
              >
                {getInitials(activePersonGroup.personName)}
              </span>
              {editingPersonName ? (
                <form
                  className="person-name-edit-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    handleSavePersonName(activePersonGroup)
                  }}
                >
                  <input
                    type="text"
                    className="item-input"
                    style={{ height: 32, fontSize: '0.92rem', flex: 1, minWidth: 0 }}
                    value={personNameDraft}
                    onChange={(e) => setPersonNameDraft(e.target.value)}
                    aria-label="Editar nombre"
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="debt-icon-btn is-pay"
                    disabled={!personNameDraft.trim()}
                    aria-label="Guardar nombre"
                    title="Guardar"
                  >
                    <Check size={14} strokeWidth={2.6} />
                  </button>
                  <button
                    type="button"
                    className="debt-icon-btn"
                    onClick={() => setEditingPersonName(false)}
                    aria-label="Cancelar edición"
                    title="Cancelar"
                  >
                    <X size={14} />
                  </button>
                </form>
              ) : (
                <div className="person-name-edit-row">
                  <h1 className="page-title" style={{ fontSize: '1.22rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activePersonGroup.personName}
                  </h1>
                  <button
                    id="mydebt-edit-name-btn"
                    type="button"
                    className="person-edit-trigger"
                    onClick={() => {
                      setPersonNameDraft(activePersonGroup.personName)
                      setEditingPersonName(true)
                    }}
                    aria-label="Editar nombre"
                    title="Editar nombre"
                  >
                    <Pencil size={13} />
                  </button>
                </div>
              )}
            </div>
            {!editingPersonName && (
              <span className="hero-total-amount tabular" style={{ fontSize: '1.48rem' }}>
                {formatCLP(activePersonGroup.totalPending)}
              </span>
            )}
          </div>

          <div className="action-pair" style={{ marginTop: 8, gap: 8 }}>
            <button
              id="mydebt-whatsapp-btn"
              type="button"
              className="btn btn-whatsapp btn-sm"
              style={{ minHeight: 34, fontSize: '0.81rem' }}
              onClick={() =>
                setShareTarget({
                  title: `Comprobante · ${activePersonGroup.personName}`,
                  payload: {
                    kind: 'my-debt',
                    personName: activePersonGroup.personName,
                    debts: activePersonGroup.debts,
                    isPaid: true,
                  },
                  whatsappText: paymentNotice,
                })
              }
            >
              <Share2 size={13} />
              Avisar pago
            </button>
            <button
              id="mydebt-pay-all-btn"
              type="button"
              className="btn btn-primary btn-sm"
              style={{ minHeight: 34, fontSize: '0.81rem' }}
              onClick={() => markDebtsAsPaid(activePersonGroup.debts.map((d) => d.id))}
            >
              <CheckCircle2 size={13} />
              Pagar todo
            </button>
          </div>

          <div className="creditor-bank-strip">
            {hasSavedBank ? (
              <>
                <span className="creditor-bank-summary">
                  <Landmark size={13} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {bankSummary}
                  </span>
                </span>
                <div className="creditor-bank-actions">
                  <button
                    type="button"
                    className="debt-abono-btn"
                    onClick={() => handleCopyCreditorBank(savedBank)}
                  >
                    <Copy size={11} style={{ marginRight: 3 }} />
                    Copiar
                  </button>
                  <button
                    type="button"
                    className="debt-icon-btn"
                    onClick={() =>
                      handleOpenCreditorBankModal(
                        activePersonGroup.personKey,
                        activePersonGroup.personName
                      )
                    }
                    aria-label="Editar datos bancarios"
                    title="Editar datos"
                  >
                    <Pencil size={13} />
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                className="creditor-bank-link"
                onClick={() =>
                  handleOpenCreditorBankModal(
                    activePersonGroup.personKey,
                    activePersonGroup.personName
                  )
                }
              >
                <Landmark size={13} />
                Guardar datos para transferir
              </button>
            )}
          </div>
        </section>

        {/* Simplified Debt List: Name + Amount + [Check] [Abono] [Edit] [Trash] */}
        <div className="debtor-cards-list">
          {activePersonGroup.debts.map((debt) => {
            const remaining = Math.max(0, debt.amount - debt.paidAmount)
            const isPartialOpen = partialDebtId === debt.id
            const isEditOpen = editingDebtId === debt.id
            const splitOriginLabel =
              debt.source === 'boleta' ? 'Boleta' : debt.source === 'evento' ? 'Evento' : null
            const dueState = getDueState(debt.dueDateISO)

            return (
              <article key={debt.id} className="card simple-debt-card">
                <div className="simple-debt-row">
                  <div className="simple-debt-info">
                    <div className="simple-debt-title">{debt.eventName}</div>
                    <div className="simple-debt-meta">
                      {splitOriginLabel && (
                        <>
                          <span>{splitOriginLabel}</span>
                          <span>·</span>
                        </>
                      )}
                      <span>{formatDateBadge(debt.dateISO)}</span>
                      {dueState && (
                        <>
                          <span>·</span>
                          <span className={`due-tag is-${dueState.tone}`}>{dueState.label}</span>
                        </>
                      )}
                      {debt.paidAmount > 0 && (
                        <>
                          <span>·</span>
                          <span className="tabular">Abono {formatCLP(debt.paidAmount)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <span className="simple-debt-amount tabular">{formatCLP(remaining)}</span>

                  <div className="simple-debt-actions">
                    <button
                      type="button"
                      className="debt-icon-btn is-pay"
                      onClick={() => markDebtsAsPaid([debt.id])}
                      aria-label={`Marcar ${debt.eventName} como pagada`}
                      title="Pagada"
                    >
                      <Check size={15} strokeWidth={2.6} />
                    </button>
                    <button
                      type="button"
                      className={`debt-abono-btn ${isPartialOpen ? 'is-active' : ''}`}
                      onClick={() => {
                        setEditingDebtId(null)
                        if (isPartialOpen) {
                          setPartialDebtId(null)
                          setPartialAmount(0)
                        } else {
                          setPartialDebtId(debt.id)
                          setPartialAmount(0)
                        }
                      }}
                    >
                      Abono
                    </button>
                    <button
                      type="button"
                      className={`debt-icon-btn ${isEditOpen ? 'is-active' : ''}`}
                      onClick={() => handleStartEditDebt(debt)}
                      aria-label={`Editar ${debt.eventName}`}
                      title="Editar"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="debt-icon-btn is-del"
                      onClick={() => handleDeleteEntry(debt.id)}
                      aria-label={`Borrar ${debt.eventName}`}
                      title="Borrar"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {!isEditOpen && debt.note && <p className="simple-debt-note">{debt.note}</p>}

                {isEditOpen && (
                  <form
                    className="inline-edit-box"
                    onSubmit={(e) => {
                      e.preventDefault()
                      handleSaveDebtEdit(debt)
                    }}
                  >
                    <div className="inline-edit-grid">
                      <input
                        type="text"
                        className="item-input"
                        placeholder="Motivo"
                        value={editDebtReason}
                        onChange={(e) => setEditDebtReason(e.target.value)}
                        aria-label="Editar motivo"
                        autoFocus
                      />
                      <div className="price-input-wrap">
                        <span className="price-prefix">$</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          className="item-input price-input"
                          placeholder="0"
                          value={editDebtAmount > 0 ? formatCLPNumber(editDebtAmount) : ''}
                          onChange={(e) => setEditDebtAmount(parseCLP(e.target.value))}
                          aria-label="Editar monto"
                        />
                      </div>
                    </div>
                    <div className="inline-edit-grid" style={{ gridTemplateColumns: '1fr 142px' }}>
                      <input
                        type="text"
                        className="item-input"
                        placeholder="Observación (opcional)"
                        value={editDebtNote}
                        onChange={(e) => setEditDebtNote(e.target.value)}
                        aria-label="Editar observación"
                      />
                      <input
                        type="date"
                        className="item-input"
                        value={editDebtDueDate}
                        onChange={(e) => setEditDebtDueDate(e.target.value)}
                        aria-label="Fecha de vencimiento"
                      />
                    </div>
                    <div className="inline-edit-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setEditingDebtId(null)}
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary btn-sm"
                        disabled={!editDebtReason.trim() || editDebtAmount <= 0}
                      >
                        <Check size={14} />
                        Guardar
                      </button>
                    </div>
                  </form>
                )}

                {isPartialOpen && (
                  <form
                    className="partial-pay-box"
                    onSubmit={(e) => {
                      e.preventDefault()
                      handleSavePartialPayment(debt)
                    }}
                  >
                    <div className="price-input-wrap" style={{ flex: 1 }}>
                      <span className="price-prefix">$</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="item-input price-input"
                        placeholder="Monto abonado"
                        value={partialAmount > 0 ? formatCLPNumber(partialAmount) : ''}
                        onChange={(e) => setPartialAmount(parseCLP(e.target.value))}
                        autoFocus
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={partialAmount <= 0}
                    >
                      Aplicar
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setPartialDebtId(null)
                        setPartialAmount(0)
                      }}
                    >
                      <X size={14} />
                    </button>
                  </form>
                )}
              </article>
            )
          })}
        </div>

        {renderCreditorBankModal()}

        {shareTarget && (
          <ShareReceiptModal
            title={shareTarget.title}
            payload={shareTarget.payload}
            whatsappText={shareTarget.whatsappText}
            onClose={() => setShareTarget(null)}
          />
        )}

        {feedbackToast && (
          <div className={`floating-toast ${toastVisible ? 'is-visible' : ''}`} role="status">
            <Check size={14} strokeWidth={2.8} />
            <span>{feedbackToast}</span>
          </div>
        )}
      </>
    )
  }

  // ========================================================================
  // MAIN PANEL (Summary + Add Drawer + Compact Tabs + Collapsible Search)
  // ========================================================================
  return (
    <>
      <div className="page-intro">
        <h1 className="page-title">Mis deudas</h1>
        <button
          id="open-settle-up-btn"
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onOpenSettleUp}
        >
          <ArrowLeftRight size={14} />
          Ponerse al día
          {crossedPeopleCount > 0 && (
            <span className="tab-count-pill tabular">{crossedPeopleCount}</span>
          )}
        </button>
      </div>

      {/* Total Por Pagar Hero */}
      <section className="hero-summary">
        <span className="hero-event-tag">Por pagar</span>
        <div className="hero-total-row">
          <span className="hero-total-amount tabular">{formatCLP(totalPendingAll)}</span>
          <span className="hero-mode-label tabular">
            {pendingEntries.length === 0
              ? 'Al día'
              : `${pendingPeopleCount} ${pendingPeopleCount === 1 ? 'persona' : 'personas'} · ${
                  pendingEntries.length
                } ${pendingEntries.length === 1 ? 'deuda' : 'deudas'}`}
          </span>
        </div>
      </section>

      {/* Expandable "Nueva deuda" CTA & compact close inside drawer */}
      {!showAddForm ? (
        <button
          id="toggle-new-mydebt-btn"
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => {
            setShowAddForm(true)
            setFormError(null)
            setDisambiguation(null)
          }}
          aria-expanded={false}
        >
          <Plus size={17} />
          Nueva deuda
        </button>
      ) : (
        <section className="card" aria-label="Registrar una deuda que debo">
          <div className="section-header">
            <h2 className="section-title">Registrar deuda por pagar</h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {selectedExistingKey && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setSelectedExistingKey(null)
                    setFormName('')
                  }}
                >
                  Cambiar
                </button>
              )}
              <button
                id="toggle-new-mydebt-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ minHeight: 30, padding: '0 8px', fontSize: '0.78rem' }}
                onClick={() => {
                  setShowAddForm(false)
                  setFormError(null)
                  setDisambiguation(null)
                }}
                aria-label="Cerrar ingreso"
              >
                <X size={14} />
                Cerrar
              </button>
            </div>
          </div>

          <form className="debt-form" onSubmit={handleSubmitNewDebt}>
            <div>
              <label htmlFor="mydebt-name-input" className="expense-sub-label">
                ¿A quién le debes?
              </label>
              <input
                id="mydebt-name-input"
                type="text"
                className="field-input"
                placeholder="Ej: Matías Soto"
                value={formName}
                onChange={(e) => {
                  setFormName(e.target.value)
                  setSelectedExistingKey(null)
                  setDisambiguation(null)
                  if (formError) setFormError(null)
                }}
                autoComplete="off"
              />
              <p className="field-tip">
                Recomendación: guárdalo con <strong>nombre y apellido</strong> para evitar
                confusiones si hay personas con el mismo nombre.
              </p>

              {nameSuggestions.length > 0 && !selectedExistingKey && !disambiguation && (
                <div className="chips-wrap" style={{ marginTop: 8 }}>
                  {nameSuggestions.map((prof) => (
                    <button
                      key={prof.personKey}
                      type="button"
                      className="quick-pill"
                      onClick={() => {
                        setFormName(prof.personName)
                        setSelectedExistingKey(prof.personKey)
                        setDisambiguation(null)
                      }}
                    >
                      <span
                        className={`person-avatar avatar-c${prof.colorIndex}`}
                        style={{ width: 18, height: 18, fontSize: '0.62rem' }}
                      >
                        {getInitials(prof.personName)}
                      </span>
                      {prof.personName}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="expense-editor-grid">
              <div>
                <label htmlFor="mydebt-reason-input" className="expense-sub-label">
                  Motivo
                </label>
                <input
                  id="mydebt-reason-input"
                  type="text"
                  className="field-input"
                  placeholder="Ej: Préstamo, Entradas…"
                  value={formReason}
                  onChange={(e) => {
                    setFormReason(e.target.value)
                    if (formError) setFormError(null)
                  }}
                  autoComplete="off"
                />
              </div>

              <div>
                <label htmlFor="mydebt-amount-input" className="expense-sub-label">
                  Monto (CLP)
                </label>
                <div className="price-input-wrap">
                  <span className="price-prefix">$</span>
                  <input
                    id="mydebt-amount-input"
                    type="text"
                    inputMode="numeric"
                    className="field-input price-input"
                    placeholder="0"
                    value={formAmount > 0 ? formatCLPNumber(formAmount) : ''}
                    onChange={(e) => {
                      setFormAmount(parseCLP(e.target.value))
                      if (formError) setFormError(null)
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="expense-editor-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <div>
                <label htmlFor="mydebt-due-input" className="expense-sub-label">
                  Fecha límite (opcional)
                </label>
                <input
                  id="mydebt-due-input"
                  type="date"
                  className="field-input"
                  value={formDueDate}
                  onChange={(e) => setFormDueDate(e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="mydebt-note-input" className="expense-sub-label">
                  Observación (opcional)
                </label>
                <input
                  id="mydebt-note-input"
                  type="text"
                  className="field-input"
                  placeholder="Ej: Pago a fin de mes…"
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  autoComplete="off"
                />
              </div>
            </div>

            {formError && (
              <div className="inline-alert is-warning" role="alert">
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{formError}</span>
              </div>
            )}

            {disambiguation ? (
              <div className="disambig-box" role="alert">
                <div className="section-title">¿Es la misma persona?</div>
                <p className="payer-hint">
                  Ya tienes un registro con nombre parecido. Elige si sumamos esta deuda a la misma
                  persona o si quieres guardarla como otra:
                </p>
                <div className="disambig-actions">
                  {disambiguation.map((cand) => (
                    <button
                      key={cand.personKey}
                      type="button"
                      className="btn btn-primary btn-sm btn-block"
                      onClick={() =>
                        commitManualDebt(cand.personKey, cand.personName, cand.colorIndex)
                      }
                    >
                      <Check size={15} />
                      Sí, sumar a {cand.personName}
                      {cand.pendingAmount > 0 ? ` (${formatCLP(cand.pendingAmount)})` : ''}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm btn-block"
                    onClick={() =>
                      commitManualDebt(createId('pk'), formName.trim(), (allProfiles.length + 1) % 8)
                    }
                  >
                    <UserPlus size={15} />
                    No, guardar a “{formName.trim()}” como otra persona
                  </button>
                </div>
              </div>
            ) : (
              <button id="save-new-mydebt-btn" type="submit" className="btn btn-primary btn-block">
                <Plus size={17} />
                Agregar deuda
              </button>
            )}
          </form>
        </section>
      )}

      {/* Compact Pendientes / Historial + collapsible search button on the same row */}
      <div className="panel-controls-row">
        <div className="slim-switcher" role="tablist" aria-label="Vista de mis deudas">
          <button
            id="mydebts-tab-pending"
            type="button"
            role="tab"
            aria-selected={panelTab === 'pending'}
            className={`slim-tab ${panelTab === 'pending' ? 'is-active' : ''}`}
            onClick={() => setPanelTab('pending')}
          >
            <span>Pendientes</span>
            <span className="tab-count-pill tabular">{pendingPeopleCount}</span>
          </button>
          <button
            id="mydebts-tab-history"
            type="button"
            role="tab"
            aria-selected={panelTab === 'history'}
            className={`slim-tab ${panelTab === 'history' ? 'is-active' : ''}`}
            onClick={() => setPanelTab('history')}
          >
            <History size={13} />
            <span>Historial</span>
            <span className="tab-count-pill tabular">{paidEntries.length}</span>
          </button>
        </div>

        {(pendingEntries.length > 0 || paidEntries.length > 0) && (
          <button
            id="mydebts-search-toggle-btn"
            type="button"
            className={`search-toggle-btn ${
              showSearch || searchQuery || hasActiveFilters ? 'is-active' : ''
            }`}
            onClick={() => {
              setShowSearch((prev) => {
                if (prev) setShowFiltersPopover(false)
                return !prev
              })
            }}
            aria-label="Buscar y filtrar"
            aria-expanded={showSearch}
          >
            <Search size={16} />
            {(searchQuery || hasActiveFilters) && <span className="filter-dot" />}
          </button>
        )}
      </div>

      {/* Collapsible Search Bar with single Filter Button inside */}
      {showSearch && (pendingEntries.length > 0 || paidEntries.length > 0) && (
        <div className="filter-stack">
          <div className="search-wrap">
            <Search size={15} className="search-icon" />
            <input
              id="mydebts-search-input"
              type="text"
              className="field-input search-input search-input-with-filter"
              placeholder="Buscar por nombre, evento o motivo…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoFocus
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear search-clear-shifted"
                onClick={() => setSearchQuery('')}
                aria-label="Limpiar búsqueda"
              >
                <X size={14} />
              </button>
            )}
            <button
              id="mydebts-filter-toggle-btn"
              type="button"
              className={`search-filter-btn ${
                showFiltersPopover || hasActiveFilters ? 'is-active' : ''
              }`}
              onClick={() => setShowFiltersPopover((prev) => !prev)}
              aria-label="Abrir filtros y orden"
              aria-expanded={showFiltersPopover}
            >
              <SlidersHorizontal size={15} />
              {hasActiveFilters && <span className="filter-dot" />}
            </button>
          </div>

          {showFiltersPopover && (
            <div className="filter-popover">
              <div className="filter-popover-row">
                <span className="filter-popover-lbl">Origen</span>
                <div className="filter-group">
                  {(
                    [
                      ['all', 'Todos'],
                      ['splits', 'De cuentas'],
                      ['manual', 'Préstamos'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`filter-pill ${sourceFilter === val ? 'is-active' : ''}`}
                      onClick={() => setSourceFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {panelTab === 'pending' && (
                <div className="filter-popover-row">
                  <span className="filter-popover-lbl">Ordenar</span>
                  <div className="filter-group">
                    {(
                      [
                        ['amount', 'Mayor $'],
                        ['due', 'Vence'],
                        ['recent', 'Reciente'],
                        ['name', 'A–Z'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`filter-pill ${sortBy === val ? 'is-active' : ''}`}
                        onClick={() => setSortBy(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* LIST: PENDIENTES (Grouped by person) */}
      {panelTab === 'pending' ? (
        filteredGroups.length === 0 ? (
          <section className="card empty-state">
            <CowMascot size={72} variant="rain" />
            <h2 className="empty-title">
              {pendingEntries.length === 0
                ? 'No le debes plata a nadie'
                : 'Sin resultados para tu búsqueda'}
            </h2>
            <p className="empty-desc">
              {pendingEntries.length === 0
                ? 'Presiona “Nueva deuda” arriba o confirma una cuenta donde otro pagó en Dividir cuentas.'
                : 'Prueba limpiando los filtros o buscando otro nombre o motivo.'}
            </p>
          </section>
        ) : (
          <div className="debtor-cards-list" role="list" aria-label="Personas a quienes les debes">
            {filteredGroups.map((group) => {
              const eventTitles = Array.from(new Set(group.debts.map((d) => d.eventName)))
              const subtitle =
                group.debts.length === 1
                  ? eventTitles[0]
                  : `${group.debts.length} deudas · ${eventTitles.slice(0, 2).join(', ')}${
                      eventTitles.length > 2 ? '…' : ''
                    }`
              const dueState = getDueState(group.earliestDueISO)

              return (
                <button
                  key={group.personKey}
                  type="button"
                  className="debtor-person-card"
                  role="listitem"
                  onClick={() => {
                    onSelectPersonKey(group.personKey, 'push')
                    setPartialDebtId(null)
                  }}
                >
                  <div className="person-share-identity" style={{ flex: 1 }}>
                    <span className={`person-avatar person-avatar-lg avatar-c${group.colorIndex}`}>
                      {getInitials(group.personName)}
                    </span>
                    <div style={{ minWidth: 0, textAlign: 'left' }}>
                      <div className="person-share-name">{group.personName}</div>
                      <div className="debtor-card-sub">{subtitle}</div>
                      {dueState && (
                        <div className={`due-tag is-${dueState.tone}`} style={{ marginTop: 2 }}>
                          <Calendar size={11} />
                          <span>{dueState.label}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="debtor-card-right">
                    <span className="person-share-amount tabular">
                      {formatCLP(group.totalPending)}
                    </span>
                    <ChevronRight size={17} className="debtor-chevron" />
                  </div>
                </button>
              )
            })}
          </div>
        )
      ) : (
        /* LIST: HISTORIAL (Paid debts) */
        filteredHistory.length === 0 ? (
          <section className="card empty-state">
            <CowMascot size={72} variant="rain" />
            <h2 className="empty-title">
              {paidEntries.length === 0 ? 'Historial vacío' : 'Sin resultados en historial'}
            </h2>
            <p className="empty-desc">
              {paidEntries.length === 0
                ? 'Cuando marques una deuda como pagada, saldrá de pendientes y quedará registrada aquí.'
                : 'Intenta con otro término o filtro.'}
            </p>
          </section>
        ) : (
          <div className="debtor-cards-list">
            {filteredHistory.map((entry) => (
              <article key={entry.id} className="card history-card">
                <div className="person-share-head">
                  <div className="person-share-identity">
                    <span className={`person-avatar avatar-c${entry.colorIndex}`}>
                      {getInitials(entry.personName)}
                    </span>
                    <div>
                      <div className="person-share-name" style={{ fontSize: '0.92rem' }}>
                        {entry.personName}
                      </div>
                      <div className="assign-item-sub">
                        {entry.eventName} · Pagado {formatDateBadge(entry.paidAtISO ?? entry.dateISO)}
                      </div>
                    </div>
                  </div>
                  <div className="net-col">
                    <span className="paid-pill">Pagado</span>
                    <span className="tabular" style={{ fontWeight: 750, fontSize: '0.98rem' }}>
                      {formatCLP(entry.amount)}
                    </span>
                  </div>
                </div>

                {entry.note && (
                  <p className="simple-debt-note" style={{ margin: 0 }}>
                    {entry.note}
                  </p>
                )}

                <div className="debt-card-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleRestoreToPending(entry.id)}
                  >
                    <RotateCcw size={13} />
                    Volver a pendiente
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      setShareTarget({
                        title: `Pagado · ${entry.personName}`,
                        payload: {
                          kind: 'my-debt',
                          personName: entry.personName,
                          debts: [entry],
                          isPaid: true,
                        },
                        whatsappText: buildPaymentNoticeMessage({
                          personName: entry.personName,
                          debts: [entry],
                        }),
                      })
                    }
                  >
                    <Share2 size={13} />
                    Avisar
                  </button>
                  <button
                    type="button"
                    className="icon-action-btn is-danger"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => handleDeleteEntry(entry.id)}
                    aria-label="Eliminar del historial"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )
      )}

      {shareTarget && (
        <ShareReceiptModal
          title={shareTarget.title}
          payload={shareTarget.payload}
          whatsappText={shareTarget.whatsappText}
          onClose={() => setShareTarget(null)}
        />
      )}

      {feedbackToast && (
        <div className={`floating-toast ${toastVisible ? 'is-visible' : ''}`} role="status">
          <Check size={14} strokeWidth={2.8} />
          <span>{feedbackToast}</span>
        </div>
      )}
    </>
  )
}
