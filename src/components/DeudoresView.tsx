import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  CreditCard,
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
import { createId, normalizeName, storageService } from '../services/storage'
import type { BankDetails, DebtorEntry } from '../types/models'
import { formatCLP, formatCLPNumber, parseCLP } from '../utils/currency'
import {
  computeInstallmentsPaidAmount,
  getInstallmentAmount,
  getPaidInstallments,
  isInstallmentDebt,
  splitPendingTotals,
  toggleInstallmentOnEntry,
} from '../utils/installments'
import type { ReceiptSharePayload } from '../utils/receiptImage'
import {
  buildBankDetailsWhatsAppMessage,
  buildDebtorReminderMessage,
  openWhatsAppShare,
} from '../utils/whatsapp'
import { CowMascot } from './CowMascot'
import { ShareReceiptModal } from './ShareReceiptModal'

type PanelTab = 'pending' | 'history'
type SourceFilter = 'all' | 'splits' | 'manual'
type SortOption = 'amount' | 'recent' | 'name'

interface PersonProfile {
  personKey: string
  personName: string
  colorIndex: number
  pendingAmount: number
  pendingCount: number
  totalRecords: number
}

interface PersonGroup {
  personKey: string
  personName: string
  colorIndex: number
  debts: DebtorEntry[]
  totalPending: number
  regularPending: number
  installmentsPending: number
  latestCreatedAt: number
}

interface DisambiguationCandidate {
  personKey: string
  personName: string
  colorIndex: number
  pendingAmount: number
  pendingCount: number
}

interface DeudoresViewProps {
  debtors: DebtorEntry[]
  selectedPersonKey: string | null
  onSelectPersonKey: (
    key: string | null,
    mode?: 'push' | 'back' | 'silentPop' | 'replace'
  ) => void
  onDebtorsChange: (next: DebtorEntry[]) => void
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
    return new Intl.DateTimeFormat('es-CL', {
      day: 'numeric',
      month: 'short',
    }).format(new Date(dateISO))
  } catch {
    return ''
  }
}

function hasAnyBankField(d: BankDetails): boolean {
  return Boolean(
    d.holderName.trim() ||
      d.rut.trim() ||
      d.bank.trim() ||
      d.accountType.trim() ||
      d.accountNumber.trim() ||
      d.email.trim()
  )
}

export function DeudoresView({
  debtors,
  selectedPersonKey,
  onSelectPersonKey,
  onDebtorsChange,
}: DeudoresViewProps) {
  const [panelTab, setPanelTab] = useState<PanelTab>('pending')
  const [searchQuery, setSearchQuery] = useState('')
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('amount')
  const [showSearch, setShowSearch] = useState(false)
  const [showFiltersPopover, setShowFiltersPopover] = useState(false)

  // Collapsible "Nueva deuda o deudor" drawer
  const [showAddForm, setShowAddForm] = useState(false)
  const [formName, setFormName] = useState('')
  const [selectedExistingKey, setSelectedExistingKey] = useState<string | null>(null)
  const [formAmount, setFormAmount] = useState(0)
  const [formReason, setFormReason] = useState('')
  const [formNote, setFormNote] = useState('')
  const [formIsInstallments, setFormIsInstallments] = useState(false)
  const [formInstallmentsCount, setFormInstallmentsCount] = useState(3)
  const [formInstallmentInputMode, setFormInstallmentInputMode] = useState<'total' | 'per_cuota'>(
    'total'
  )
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
  const [editDebtNote, setEditDebtNote] = useState('')
  const [editDebtInstallments, setEditDebtInstallments] = useState(0)
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null)
  const [toastVisible, setToastVisible] = useState(false)
  const toastHideTimerRef = useRef<number | null>(null)
  const toastClearTimerRef = useRef<number | null>(null)

  // Unified "Mis datos" bank details modal (save + send via WhatsApp)
  const [bankDetails, setBankDetails] = useState<BankDetails>(() => storageService.getBankDetails())
  const [showBankModal, setShowBankModal] = useState(false)
  const [bankDraft, setBankDraft] = useState<BankDetails>(bankDetails)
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

  const allProfiles = useMemo<PersonProfile[]>(() => {
    const map = new Map<string, PersonProfile>()
    for (const entry of debtors) {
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
  }, [debtors])

  const pendingEntries = useMemo(
    () => debtors.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0),
    [debtors]
  )

  const paidEntries = useMemo(
    () =>
      debtors
        .filter((d) => d.status === 'paid')
        .sort((a, b) => {
          const tA = a.paidAtISO ? new Date(a.paidAtISO).getTime() : a.createdAt
          const tB = b.paidAtISO ? new Date(b.paidAtISO).getTime() : b.createdAt
          return tB - tA
        }),
    [debtors]
  )

  const {
    regularTotal: totalPendingRegular,
    installmentsTotal: totalPendingInstallments,
  } = useMemo(() => splitPendingTotals(pendingEntries), [pendingEntries])

  const pendingPeopleCount = useMemo(
    () => new Set(pendingEntries.map((d) => d.personKey)).size,
    [pendingEntries]
  )

  const hasActiveFilters = sourceFilter !== 'all' || sortBy !== 'amount'

  // Group pending debts by personKey, applying search + source filter + sort
  const filteredGroups = useMemo<PersonGroup[]>(() => {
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

    const map = new Map<string, PersonGroup>()
    for (const entry of matchingEntries) {
      const rem = Math.max(0, entry.amount - entry.paidAmount)
      const isCuotas = isInstallmentDebt(entry)
      const existing = map.get(entry.personKey)
      if (!existing) {
        map.set(entry.personKey, {
          personKey: entry.personKey,
          personName: entry.personName,
          colorIndex: entry.colorIndex,
          debts: [entry],
          totalPending: rem,
          regularPending: isCuotas ? 0 : rem,
          installmentsPending: isCuotas ? rem : 0,
          latestCreatedAt: entry.createdAt,
        })
      } else {
        existing.debts.push(entry)
        existing.totalPending += rem
        if (isCuotas) {
          existing.installmentsPending += rem
        } else {
          existing.regularPending += rem
        }
        existing.latestCreatedAt = Math.max(existing.latestCreatedAt, entry.createdAt)
      }
    }

    const groups = Array.from(map.values())
    if (sortBy === 'amount') {
      groups.sort((a, b) => b.totalPending - a.totalPending)
    } else if (sortBy === 'recent') {
      groups.sort((a, b) => b.latestCreatedAt - a.latestCreatedAt)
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

  const activePersonGroup = useMemo<PersonGroup | null>(() => {
    if (!selectedPersonKey) return null
    const personDebts = pendingEntries
      .filter((d) => d.personKey === selectedPersonKey)
      .sort((a, b) => b.createdAt - a.createdAt)
    if (personDebts.length === 0) return null

    const { regularTotal, installmentsTotal } = splitPendingTotals(personDebts)

    return {
      personKey: selectedPersonKey,
      personName: personDebts[0].personName,
      colorIndex: personDebts[0].colorIndex,
      debts: personDebts,
      totalPending: regularTotal + installmentsTotal,
      regularPending: regularTotal,
      installmentsPending: installmentsTotal,
      latestCreatedAt: personDebts[0].createdAt,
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
    setFormNote('')
    setFormIsInstallments(false)
    setFormInstallmentsCount(3)
    setFormInstallmentInputMode('total')
    setFormError(null)
    setDisambiguation(null)
  }

  function commitManualDebt(targetKey: string, targetName: string, targetColorIndex: number) {
    const safeCuotas = formIsInstallments
      ? Math.max(2, Math.min(48, Math.round(formInstallmentsCount || 2)))
      : 0
    const finalAmount =
      safeCuotas >= 2 && formInstallmentInputMode === 'per_cuota'
        ? formAmount * safeCuotas
        : formAmount

    const newEntry: DebtorEntry = {
      id: createId('debtor'),
      personKey: targetKey,
      personName: targetName,
      colorIndex: targetColorIndex,
      source: 'manual',
      eventName: formReason.trim() || 'Préstamo / pago',
      amount: finalAmount,
      paidAmount: 0,
      status: 'pending',
      itemsSummary: [],
      note: formNote.trim() || undefined,
      installmentsTotal: safeCuotas >= 2 ? safeCuotas : undefined,
      installmentsPaid: safeCuotas >= 2 ? [] : undefined,
      dateISO: new Date().toISOString(),
      createdAt: Date.now(),
    }

    onDebtorsChange([newEntry, ...debtors])
    resetAddForm()
    setShowAddForm(false)
    setPanelTab('pending')
    showToast(
      safeCuotas >= 2
        ? `Agregado en ${safeCuotas} cuotas · ${formatCLP(newEntry.amount)}`
        : `Agregado a ${newEntry.personName} · ${formatCLP(newEntry.amount)}`
    )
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
      setFormError('Ingresa el nombre del deudor (idealmente nombre y apellido).')
      return
    }
    if (formAmount <= 0) {
      setFormError('Ingresa un monto mayor a $0.')
      return
    }
    if (!formReason.trim()) {
      setFormError('Ingresa el motivo (ej: Préstamo, Entradas, Uber…).')
      return
    }
    if (formIsInstallments && (formInstallmentsCount < 2 || formInstallmentsCount > 48)) {
      setFormError('Ingresa una cantidad de cuotas entre 2 y 48.')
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
    const next = debtors.map((entry) =>
      idSet.has(entry.id)
        ? {
            ...entry,
            paidAmount: entry.amount,
            status: 'paid' as const,
            paidAtISO: nowISO,
            installmentsPaid: isInstallmentDebt(entry)
              ? Array.from({ length: entry.installmentsTotal! }, (_, i) => i + 1)
              : entry.installmentsPaid,
          }
        : entry
    )
    onDebtorsChange(next)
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

  function handleToggleInstallment(entry: DebtorEntry, cuotaIndex: number) {
    const { updated, isNowFullyPaid, wasMarkedPaid } = toggleInstallmentOnEntry(entry, cuotaIndex)
    const next = debtors.map((d) => (d.id === entry.id ? updated : d))
    onDebtorsChange(next)

    if (isNowFullyPaid && selectedPersonKey) {
      const stillPending = next.some(
        (d) => d.personKey === selectedPersonKey && d.status !== 'paid' && d.amount - d.paidAmount > 0
      )
      if (!stillPending) {
        onSelectPersonKey(null, 'silentPop')
      }
    }

    const total = updated.installmentsTotal ?? 0
    const paidCount = getPaidInstallments(updated).length
    showToast(
      isNowFullyPaid
        ? '¡Todas las cuotas pagadas! Movida al historial'
        : wasMarkedPaid
          ? `Cuota ${cuotaIndex} pagada (${paidCount}/${total})`
          : `Cuota ${cuotaIndex} desmarcada`
    )
  }

  function handleSavePartialPayment(entry: DebtorEntry) {
    if (partialAmount <= 0) return
    const nextPaid = Math.min(entry.amount, entry.paidAmount + partialAmount)
    const isNowPaid = nextPaid >= entry.amount
    const nowISO = new Date().toISOString()

    const next = debtors.map((d) =>
      d.id === entry.id
        ? {
            ...d,
            paidAmount: nextPaid,
            status: isNowPaid ? ('paid' as const) : ('partial' as const),
            paidAtISO: isNowPaid ? nowISO : d.paidAtISO,
          }
        : d
    )
    onDebtorsChange(next)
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
    const next = debtors.map((entry) =>
      entry.id === id
        ? {
            ...entry,
            paidAmount: 0,
            status: 'pending' as const,
            paidAtISO: undefined,
            installmentsPaid: isInstallmentDebt(entry) ? [] : entry.installmentsPaid,
          }
        : entry
    )
    onDebtorsChange(next)
    showToast('Devuelta a pendientes')
  }

  function handleDeleteEntry(id: string) {
    const next = debtors.filter((entry) => entry.id !== id)
    onDebtorsChange(next)
    if (selectedPersonKey) {
      const stillPending = next.some(
        (d) => d.personKey === selectedPersonKey && d.status !== 'paid'
      )
      if (!stillPending) onSelectPersonKey(null, 'silentPop')
    }
  }

  function handleOpenAddForPerson(group: PersonGroup) {
    onSelectPersonKey(null, 'silentPop')
    setPanelTab('pending')
    setShowAddForm(true)
    setFormName(group.personName)
    setSelectedExistingKey(group.personKey)
    setFormAmount(0)
    setFormReason('')
    setFormNote('')
    setFormIsInstallments(false)
    setFormInstallmentsCount(3)
    setFormInstallmentInputMode('total')
    setFormError(null)
    setDisambiguation(null)
  }

  function handleSavePersonName(group: PersonGroup) {
    const clean = personNameDraft.trim()
    if (!clean) return
    const normNew = normalizeName(clean)
    const matchingOther = allProfiles.find(
      (p) => p.personKey !== group.personKey && normalizeName(p.personName) === normNew
    )
    const targetKey = matchingOther ? matchingOther.personKey : group.personKey
    const targetColor = matchingOther ? matchingOther.colorIndex : group.colorIndex

    const next = debtors.map((entry) =>
      entry.personKey === group.personKey
        ? {
            ...entry,
            personKey: targetKey,
            personName: clean,
            colorIndex: targetColor,
          }
        : entry
    )
    onDebtorsChange(next)
    onSelectPersonKey(targetKey, 'replace')
    setEditingPersonName(false)
    showToast(matchingOther ? `Unificado con ${clean}` : 'Nombre actualizado')
  }

  function handleStartEditDebt(debt: DebtorEntry) {
    if (editingDebtId === debt.id) {
      setEditingDebtId(null)
      return
    }
    setPartialDebtId(null)
    setPartialAmount(0)
    setEditingDebtId(debt.id)
    setEditDebtReason(debt.eventName)
    setEditDebtAmount(debt.amount)
    setEditDebtNote(debt.note ?? '')
    setEditDebtInstallments(isInstallmentDebt(debt) ? debt.installmentsTotal! : 0)
  }

  function handleSaveDebtEdit(debt: DebtorEntry) {
    const cleanReason = editDebtReason.trim()
    if (!cleanReason || editDebtAmount <= 0) return
    const nowISO = new Date().toISOString()
    const nextCuotasTotal =
      editDebtInstallments >= 2 ? Math.min(48, Math.round(editDebtInstallments)) : undefined

    let nextPaidList: number[] | undefined
    let nextPaid: number
    if (nextCuotasTotal) {
      const prevPaidList = getPaidInstallments(debt).filter((i) => i <= nextCuotasTotal)
      nextPaidList = prevPaidList
      nextPaid =
        prevPaidList.length >= nextCuotasTotal
          ? editDebtAmount
          : computeInstallmentsPaidAmount(editDebtAmount, nextCuotasTotal, prevPaidList)
    } else {
      nextPaid = Math.min(debt.paidAmount, editDebtAmount)
    }

    const isNowPaid = nextPaid >= editDebtAmount

    const next = debtors.map((d) =>
      d.id === debt.id
        ? {
            ...d,
            eventName: cleanReason,
            amount: editDebtAmount,
            paidAmount: nextPaid,
            installmentsTotal: nextCuotasTotal,
            installmentsPaid: nextPaidList,
            status: isNowPaid
              ? ('paid' as const)
              : nextPaid > 0
                ? ('partial' as const)
                : ('pending' as const),
            paidAtISO: isNowPaid ? (d.paidAtISO ?? nowISO) : undefined,
            note: editDebtNote.trim() || undefined,
          }
        : d
    )
    onDebtorsChange(next)
    setEditingDebtId(null)

    if (isNowPaid && selectedPersonKey) {
      const stillPending = next.some(
        (d) => d.personKey === selectedPersonKey && d.status !== 'paid' && d.amount - d.paidAmount > 0
      )
      if (!stillPending) onSelectPersonKey(null, 'silentPop')
    }

    showToast('Deuda actualizada')
  }

  function handleSaveBankModal(e: React.FormEvent) {
    e.preventDefault()
    storageService.saveBankDetails(bankDraft)
    setBankDetails(bankDraft)
    setShowBankModal(false)
    showToast('Datos guardados')
  }

  function handleSendBankWhatsApp() {
    if (!hasAnyBankField(bankDraft)) return
    storageService.saveBankDetails(bankDraft)
    setBankDetails(bankDraft)
    openWhatsAppShare(buildBankDetailsWhatsAppMessage(bankDraft))
  }

  // ========================================================================
  // PERSON DETAIL VIEW (Simplified & Clean)
  // ========================================================================
  if (activePersonGroup) {
    const reminderMessage = buildDebtorReminderMessage({
      personName: activePersonGroup.personName,
      debts: activePersonGroup.debts,
      bankDetails,
    })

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

        {/* Clean Header: Name + Total on the right, then compact Cobrar & Pagar todo */}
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
                    aria-label="Editar nombre del deudor"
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
                    id="debtor-edit-name-btn"
                    type="button"
                    className="person-edit-trigger"
                    onClick={() => {
                      setPersonNameDraft(activePersonGroup.personName)
                      setEditingPersonName(true)
                    }}
                    aria-label="Editar nombre del deudor"
                    title="Editar nombre"
                  >
                    <Pencil size={13} />
                  </button>
                </div>
              )}
            </div>
            {!editingPersonName && (
              <div className="cuotas-amount-col">
                <span className="hero-total-amount tabular" style={{ fontSize: '1.48rem' }}>
                  {formatCLP(activePersonGroup.regularPending)}
                </span>
                {activePersonGroup.installmentsPending > 0 && (
                  <span className="person-cuotas-sub tabular">
                    En cuotas: {formatCLP(activePersonGroup.installmentsPending)}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="action-pair" style={{ marginTop: 8, gap: 8 }}>
            <button
              id="debtor-whatsapp-btn"
              type="button"
              className="btn btn-whatsapp btn-sm"
              style={{ minHeight: 34, fontSize: '0.81rem' }}
              onClick={() =>
                setShareTarget({
                  title: `Cobro · ${activePersonGroup.personName}`,
                  payload: {
                    kind: 'debtor',
                    personName: activePersonGroup.personName,
                    debts: activePersonGroup.debts,
                    bankDetails,
                    isPaid: false,
                  },
                  whatsappText: reminderMessage,
                })
              }
            >
              <Share2 size={13} />
              Cobrar
            </button>
            <button
              id="debtor-pay-all-btn"
              type="button"
              className="btn btn-primary btn-sm"
              style={{ minHeight: 34, fontSize: '0.81rem' }}
              onClick={() => markDebtsAsPaid(activePersonGroup.debts.map((d) => d.id))}
            >
              <CheckCircle2 size={13} />
              Pagar todo
            </button>
          </div>
        </section>

        {/* Simplified Debt List: Name + Amount + [Check] [Abono] [Edit] [Trash] + Clickable Cuotas */}
        <div className="debtor-cards-list">
          {activePersonGroup.debts.map((debt) => {
            const remaining = Math.max(0, debt.amount - debt.paidAmount)
            const isPartialOpen = partialDebtId === debt.id
            const isEditOpen = editingDebtId === debt.id
            const isCuotas = isInstallmentDebt(debt)
            const cuotasTotal = isCuotas ? debt.installmentsTotal! : 0
            const paidCuotas = isCuotas ? getPaidInstallments(debt) : []
            const perCuotaAmount = isCuotas ? getInstallmentAmount(debt.amount, cuotasTotal, cuotasTotal) : 0
            const splitOriginLabel =
              debt.source === 'boleta' ? 'Boleta' : debt.source === 'evento' ? 'Evento' : null

            return (
              <article key={debt.id} className="card simple-debt-card">
                <div className="simple-debt-row">
                  <div className="simple-debt-info">
                    <div className="simple-debt-title">{debt.eventName}</div>
                    <div className="simple-debt-meta">
                      {isCuotas && (
                        <span className="cuotas-badge tabular">
                          <CreditCard size={10} />
                          {paidCuotas.length}/{cuotasTotal} cuotas
                        </span>
                      )}
                      {splitOriginLabel && (
                        <>
                          <span>{splitOriginLabel}</span>
                          <span>·</span>
                        </>
                      )}
                      <span>{formatDateBadge(debt.dateISO)}</span>
                      {!isCuotas && debt.paidAmount > 0 && (
                        <>
                          <span>·</span>
                          <span className="tabular">Abono {formatCLP(debt.paidAmount)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <span
                    className="simple-debt-amount tabular"
                    style={isCuotas ? { color: 'var(--cuotas)' } : undefined}
                  >
                    {formatCLP(remaining)}
                  </span>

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
                    {!isCuotas && (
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
                    )}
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

                {/* Interactive clickable cuotas tracker */}
                {!isEditOpen && isCuotas && (
                  <div className="cuotas-tracker" aria-label={`Cuotas de ${debt.eventName}`}>
                    <div className="cuotas-tracker-head tabular">
                      <span>
                        Toca cada cuota pagada · {formatCLP(perCuotaAmount)} c/u
                      </span>
                      <span style={{ color: 'var(--cuotas)', fontWeight: 700 }}>
                        {paidCuotas.length}/{cuotasTotal}
                      </span>
                    </div>
                    <div className="cuotas-progress-track" aria-hidden="true">
                      <div
                        className="cuotas-progress-fill"
                        style={{ width: `${Math.round((paidCuotas.length / cuotasTotal) * 100)}%` }}
                      />
                    </div>
                    <div className="cuotas-grid">
                      {Array.from({ length: cuotasTotal }, (_, idx) => {
                        const cuotaNum = idx + 1
                        const isPaid = paidCuotas.includes(cuotaNum)
                        const cuotaAmt = getInstallmentAmount(debt.amount, cuotasTotal, cuotaNum)
                        return (
                          <button
                            key={cuotaNum}
                            type="button"
                            className={`cuota-chip tabular ${isPaid ? 'is-paid' : ''}`}
                            onClick={() => handleToggleInstallment(debt, cuotaNum)}
                            aria-pressed={isPaid}
                            aria-label={`Cuota ${cuotaNum} de ${cuotasTotal} (${formatCLP(cuotaAmt)})${
                              isPaid ? ', pagada' : ', pendiente'
                            }`}
                            title={`Cuota ${cuotaNum} · ${formatCLP(cuotaAmt)}`}
                          >
                            {isPaid && <Check size={12} strokeWidth={3} />}
                            <span>{cuotaNum}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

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
                    {debt.source === 'manual' && (
                      <div className="cuotas-config-row">
                        <span className="expense-sub-label" style={{ margin: 0 }}>
                          Cuotas (0 = sin cuotas)
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={48}
                          className="cuotas-custom-input tabular"
                          value={editDebtInstallments}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10)
                            setEditDebtInstallments(Number.isNaN(v) ? 0 : Math.max(0, Math.min(48, v)))
                          }}
                          aria-label="Cantidad de cuotas"
                        />
                      </div>
                    )}
                    <input
                      type="text"
                      className="item-input"
                      placeholder="Observación (opcional)"
                      value={editDebtNote}
                      onChange={(e) => setEditDebtNote(e.target.value)}
                      aria-label="Editar observación"
                    />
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

                {!isCuotas && isPartialOpen && (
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
  // MAIN PANEL (Summary + Add Drawer + Compact Tabs + Unified Search/Filter)
  // ========================================================================
  const previewCuotasCount = Math.max(2, Math.min(48, Math.round(formInstallmentsCount || 2)))
  const previewTotalCuotasAmount =
    formInstallmentInputMode === 'per_cuota' ? formAmount * previewCuotasCount : formAmount
  const previewPerCuotaAmount =
    formInstallmentInputMode === 'per_cuota'
      ? formAmount
      : getInstallmentAmount(formAmount, previewCuotasCount, previewCuotasCount)

  return (
    <>
      <div className="page-intro">
        <h1 className="page-title">Deudores</h1>
        <button
          id="bank-details-btn"
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setBankDraft(bankDetails)
            setShowBankModal(true)
          }}
        >
          <Landmark size={14} />
          Mis datos
        </button>
      </div>

      {/* Total Por Cobrar Hero (excludes cuotas, showing cuotas separately underneath) */}
      <section className="hero-summary">
        <span className="hero-event-tag">Por cobrar</span>
        <div className="hero-total-row">
          <span className="hero-total-amount tabular">{formatCLP(totalPendingRegular)}</span>
          <span className="hero-mode-label tabular">
            {pendingEntries.length === 0
              ? 'Al día'
              : `${pendingPeopleCount} ${pendingPeopleCount === 1 ? 'persona' : 'personas'} · ${
                  pendingEntries.length
                } ${pendingEntries.length === 1 ? 'deuda' : 'deudas'}`}
          </span>
        </div>
        {totalPendingInstallments > 0 && (
          <div className="hero-cuotas-sub tabular" aria-label="Total pendiente en cuotas">
            <CreditCard size={13} />
            <span>En cuotas: {formatCLP(totalPendingInstallments)}</span>
          </div>
        )}
      </section>

      {/* Expandable "Nueva deuda o deudor" CTA & compact close inside drawer */}
      {!showAddForm ? (
        <button
          id="toggle-new-debt-btn"
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => {
            setShowAddForm(true)
            setFormError(null)
            setDisambiguation(null)
          }}
          aria-expanded={false}
        >
          <UserPlus size={17} />
          Nueva deuda o deudor
        </button>
      ) : (
        <section className="card" aria-label="Ingresar nueva deuda o deudor">
          <div className="section-header">
            <h2 className="section-title">Registrar deuda o préstamo</h2>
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
                id="toggle-new-debt-btn"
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
              <label htmlFor="debtor-name-input" className="expense-sub-label">
                Nombre del deudor
              </label>
              <input
                id="debtor-name-input"
                type="text"
                className="field-input"
                placeholder="Ej: Camila Rojas"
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
                <label htmlFor="debtor-reason-input" className="expense-sub-label">
                  Motivo
                </label>
                <input
                  id="debtor-reason-input"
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
                <label htmlFor="debtor-amount-input" className="expense-sub-label">
                  {formIsInstallments && formInstallmentInputMode === 'per_cuota'
                    ? 'Valor cuota (CLP)'
                    : 'Monto (CLP)'}
                </label>
                <div className="price-input-wrap">
                  <span className="price-prefix">$</span>
                  <input
                    id="debtor-amount-input"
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

            {/* Compra o préstamo en cuotas toggle */}
            <button
              id="debtor-cuotas-toggle"
              type="button"
              role="switch"
              aria-checked={formIsInstallments}
              className={`cuotas-toggle-row ${formIsInstallments ? 'is-on' : ''}`}
              onClick={() => {
                setFormIsInstallments((prev) => !prev)
                if (formError) setFormError(null)
              }}
            >
              <span className="cuotas-toggle-left">
                <CreditCard size={15} />
                <span>Compra o préstamo en cuotas</span>
              </span>
              <span className={`cuotas-switch ${formIsInstallments ? 'is-on' : ''}`}>
                <span className="cuotas-switch-thumb" />
              </span>
            </button>

            {formIsInstallments && (
              <div className="cuotas-config-box">
                <div className="cuotas-config-row">
                  <span className="expense-sub-label" style={{ margin: 0 }}>
                    N° de cuotas
                  </span>
                  <div className="cuotas-presets">
                    {[2, 3, 6, 12].map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`cuotas-preset-btn tabular ${
                          formInstallmentsCount === n ? 'is-active' : ''
                        }`}
                        onClick={() => setFormInstallmentsCount(n)}
                      >
                        {n}
                      </button>
                    ))}
                    <input
                      id="debtor-cuotas-count-input"
                      type="number"
                      inputMode="numeric"
                      min={2}
                      max={48}
                      className="cuotas-custom-input tabular"
                      value={formInstallmentsCount || ''}
                      onChange={(e) => {
                        const v = parseInt(e.target.value, 10)
                        setFormInstallmentsCount(Number.isNaN(v) ? 0 : Math.min(48, Math.max(0, v)))
                        if (formError) setFormError(null)
                      }}
                      aria-label="Número de cuotas personalizado"
                    />
                  </div>
                </div>

                <div className="cuotas-config-row">
                  <span className="expense-sub-label" style={{ margin: 0 }}>
                    Monto ingresado es
                  </span>
                  <div className="cuotas-mode-pills">
                    <button
                      type="button"
                      className={`cuotas-mode-pill ${
                        formInstallmentInputMode === 'total' ? 'is-active' : ''
                      }`}
                      onClick={() => setFormInstallmentInputMode('total')}
                    >
                      Total
                    </button>
                    <button
                      type="button"
                      className={`cuotas-mode-pill ${
                        formInstallmentInputMode === 'per_cuota' ? 'is-active' : ''
                      }`}
                      onClick={() => setFormInstallmentInputMode('per_cuota')}
                    >
                      Por cuota
                    </button>
                  </div>
                </div>

                {formAmount > 0 && (
                  <div className="cuotas-preview-line tabular">
                    <span>
                      {previewCuotasCount} cuotas de {formatCLP(previewPerCuotaAmount)} c/u
                    </span>
                    <span>Total {formatCLP(previewTotalCuotasAmount)}</span>
                  </div>
                )}
              </div>
            )}

            <div>
              <label htmlFor="debtor-note-input" className="expense-sub-label">
                Observación (opcional)
              </label>
              <input
                id="debtor-note-input"
                type="text"
                className="field-input"
                placeholder="Ej: Me paga a fin de mes, le presté en efectivo…"
                value={formNote}
                onChange={(e) => setFormNote(e.target.value)}
                autoComplete="off"
              />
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
                  persona o si quieres guardarla como otro deudor:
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
                    id="save-as-separate-person-btn"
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
              <button id="save-new-debt-btn" type="submit" className="btn btn-primary btn-block">
                <Plus size={17} />
                Agregar deuda
              </button>
            )}
          </form>
        </section>
      )}

      {/* Compact Pendientes / Historial + collapsible search button on the same row */}
      <div className="panel-controls-row">
        <div className="slim-switcher" role="tablist" aria-label="Vista de deudores">
          <button
            id="debtors-tab-pending"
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
            id="debtors-tab-history"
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
            id="debtors-search-toggle-btn"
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
              id="debtors-search-input"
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
              id="debtors-filter-toggle-btn"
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
                ? 'Nadie te debe plata por ahora'
                : 'Sin resultados para tu búsqueda'}
            </h2>
            <p className="empty-desc">
              {pendingEntries.length === 0
                ? 'Presiona “Nueva deuda o deudor” arriba o confirma una cuenta en Dividir cuentas con “Listo”.'
                : 'Prueba limpiando los filtros o buscando otro nombre o motivo.'}
            </p>
          </section>
        ) : (
          <div className="debtor-cards-list" role="list" aria-label="Personas con deudas pendientes">
            {filteredGroups.map((group) => {
              const eventTitles = Array.from(new Set(group.debts.map((d) => d.eventName)))
              const subtitle =
                group.debts.length === 1
                  ? eventTitles[0]
                  : `${group.debts.length} deudas · ${eventTitles.slice(0, 2).join(', ')}${
                      eventTitles.length > 2 ? '…' : ''
                    }`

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
                    </div>
                  </div>
                  <div className="debtor-card-right">
                    <div className="cuotas-amount-col">
                      {group.regularPending > 0 ? (
                        <>
                          <span className="person-share-amount tabular">
                            {formatCLP(group.regularPending)}
                          </span>
                          {group.installmentsPending > 0 && (
                            <span className="person-cuotas-sub tabular">
                              + {formatCLP(group.installmentsPending)} cuotas
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <span
                            className="person-share-amount tabular"
                            style={{ color: 'var(--cuotas)' }}
                          >
                            {formatCLP(group.installmentsPending)}
                          </span>
                          <span className="person-cuotas-sub">en cuotas</span>
                        </>
                      )}
                    </div>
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
                ? 'Cuando marques una deuda como pagada, desaparecerá de pendientes y quedará registrada aquí.'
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
                        {entry.eventName}
                        {isInstallmentDebt(entry) ? ` · ${entry.installmentsTotal} cuotas` : ''} ·
                        Pagado {formatDateBadge(entry.paidAtISO ?? entry.dateISO)}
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
                          kind: 'debtor',
                          personName: entry.personName,
                          debts: [entry],
                          isPaid: true,
                        },
                        whatsappText: `✅ *Comprobante de pago — VaquitaApp*\n\n${entry.personName} · ${entry.eventName}: *${formatCLP(entry.amount)}* (Pagado)`,
                      })
                    }
                  >
                    <Share2 size={13} />
                    Comprobante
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

      {/* Unified "Mis datos" Modal: register bank details + send directly via WhatsApp */}
      {showBankModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Mis datos para transferencia"
          onClick={() => setShowBankModal(false)}
        >
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span className="section-title">Mis datos de transferencia</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowBankModal(false)}
              >
                Cerrar
              </button>
            </div>
            <form className="bank-modal-form" onSubmit={handleSaveBankModal}>
              <p className="payer-hint">
                Guárdalos una sola vez para compartirlos por WhatsApp o incluirlos al cobrar.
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
                  id="send-bank-whatsapp-btn"
                  type="button"
                  className="btn btn-whatsapp btn-sm"
                  style={{ minHeight: 44 }}
                  disabled={!hasAnyBankField(bankDraft)}
                  onClick={handleSendBankWhatsApp}
                >
                  <Share2 size={15} />
                  WhatsApp
                </button>
              </div>
            </form>
          </div>
        </div>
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
