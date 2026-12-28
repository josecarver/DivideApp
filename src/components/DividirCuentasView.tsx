import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarRange,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  History,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Share2,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { useNavigation } from '../contexts/NavigationContext'
import { AddBoletaToEventModal } from './AddBoletaToEventModal'
import { EventoSplitView } from './EventoSplitView'
import { ShareReceiptModal } from './ShareReceiptModal'
import { SplitHistoryView } from './SplitHistoryView'
import {
  createId,
  normalizeName,
  selectDebtorTransfers,
  selectMyDebtTransfers,
} from '../services/storage'
import {
  EXTERNAL_PAYER_ID,
  type DiscountMode,
  type PayerContribution,
  type Person,
  type ReceiptItem,
  type SavedSplit,
  type SplitKind,
  type SplitMode,
} from '../types/models'
import {
  calculateSettlement,
  calculateShares,
  formatCLP,
  formatCLPNumber,
  parseCLP,
} from '../utils/currency'
import { scanReceiptImage, type OcrProgressUpdate } from '../utils/receiptOcr'
import { buildWhatsAppSummary, copyToClipboard, openWhatsAppShare } from '../utils/whatsapp'

type FlowStep = 'setup' | 'assign' | 'preview' | 'done' | 'history'

interface DividirCuentasViewProps {
  savedSplits: SavedSplit[]
  activeEvents: SavedSplit[]
  closedEventsCount: number
  onSplitConfirmed: (split: SavedSplit) => void
  onDeleteSplit: (splitId: string) => void
  onMergeBoletaToEvent: (params: {
    boleta: SavedSplit
    targetEventId?: string | null
    newEventName?: string
  }) => SavedSplit
  onGoToDebtors: () => void
  onGoToMyDebts: () => void
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

function distributeEqually(ids: string[], total: number): Record<string, number> {
  const next: Record<string, number> = {}
  if (ids.length === 0) return next
  const base = Math.floor(total / ids.length)
  const rem = total - base * ids.length
  ids.forEach((id, idx) => {
    next[id] = base + (idx < rem ? 1 : 0)
  })
  return next
}

export function DividirCuentasView({
  savedSplits,
  activeEvents,
  closedEventsCount,
  onSplitConfirmed,
  onDeleteSplit,
  onMergeBoletaToEvent,
  onGoToDebtors,
  onGoToMyDebts,
}: DividirCuentasViewProps) {
  const nav = useNavigation()
  const boletaFlowDepthRef = useRef(0)
  const [splitKind, setSplitKind] = useState<SplitKind>('boleta')
  const [eventoInSetup, setEventoInSetup] = useState(true)
  const [editingEventoSplit, setEditingEventoSplit] = useState<SavedSplit | null>(null)
  const [editingHistoryId, setEditingHistoryId] = useState<string | null>(null)
  const [editingOriginalDateISO, setEditingOriginalDateISO] = useState<string | null>(null)
  const [historyReturnId, setHistoryReturnId] = useState<string | null>(null)
  const [showAddToEventModal, setShowAddToEventModal] = useState(false)
  const [showShareModal, setShowShareModal] = useState(false)
  const [step, setStep] = useState<FlowStep>('setup')
  const [splitId, setSplitId] = useState<string>(() => createId('split'))
  const [eventName, setEventName] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const [personInput, setPersonInput] = useState('')
  const [items, setItems] = useState<ReceiptItem[]>([])
  const [tipPercent, setTipPercent] = useState<number>(0)
  const [discountMode, setDiscountMode] = useState<DiscountMode>('none')
  const [discountValue, setDiscountValue] = useState<number>(0)
  const [tipIncludesDiscount, setTipIncludesDiscount] = useState<boolean>(false)
  const [splitMode, setSplitMode] = useState<SplitMode>('by_item')

  // Multi-payer state (1 or more payers; when >= 2, user enters how much each paid)
  const [payerIds, setPayerIds] = useState<string[]>([EXTERNAL_PAYER_ID])
  const [payerAmounts, setPayerAmounts] = useState<Record<string, number>>({})

  // Receipt image & OCR state
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null)
  const [showPhotoModal, setShowPhotoModal] = useState(false)
  const [ocrProgress, setOcrProgress] = useState<OcrProgressUpdate | null>(null)
  const [ocrNotice, setOcrNotice] = useState<string | null>(null)
  const [scannedTotal, setScannedTotal] = useState<number | null>(null)
  const [scannedSubtotal, setScannedSubtotal] = useState<number | null>(null)
  const [scannedRawText, setScannedRawText] = useState<string | null>(null)
  const [showRawOcr, setShowRawOcr] = useState(false)

  // Validation & confirmation state
  const [validationError, setValidationError] = useState<string | null>(null)
  const [finalizedSplit, setFinalizedSplit] = useState<SavedSplit | null>(null)
  const [copied, setCopied] = useState(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const personInputRef = useRef<HTMLInputElement | null>(null)
  const [personInputFocused, setPersonInputFocused] = useState(false)
  const personBlurTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (personBlurTimerRef.current !== null) window.clearTimeout(personBlurTimerRef.current)
    }
  }, [])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [step])

  const validItems = useMemo(
    () => items.filter((item) => item.name.trim().length > 0 && item.amount > 0),
    [items]
  )

  const hasYo = useMemo(
    () => people.some((p) => p.name.trim().toLowerCase() === 'yo'),
    [people]
  )

  const historyPeopleNames = useMemo(() => {
    const stats = new Map<string, { name: string; count: number; latest: number }>()
    for (const split of savedSplits) {
      const ts = split.createdAt ?? 0
      for (const p of split.people) {
        const clean = p.name.trim()
        const key = normalizeName(clean)
        if (!key || key === 'yo') continue
        const prev = stats.get(key)
        if (!prev) {
          stats.set(key, { name: clean, count: 1, latest: ts })
        } else {
          prev.count += 1
          if (ts > prev.latest) {
            prev.latest = ts
            prev.name = clean
          }
        }
      }
    }
    return Array.from(stats.values())
      .sort((a, b) => b.count - a.count || b.latest - a.latest)
      .map((entry) => entry.name)
  }, [savedSplits])

  const calc = useMemo(
    () =>
      calculateShares({
        mode: splitMode,
        people,
        items: validItems,
        tipPercent,
        discountMode,
        discountValue,
        tipIncludesDiscount,
      }),
    [splitMode, people, validItems, tipPercent, discountMode, discountValue, tipIncludesDiscount]
  )

  // Active valid payer IDs (guaranteed at least 1)
  const effectivePayerIds = useMemo(() => {
    const validPersonIds = new Set(people.map((p) => p.id))
    const filtered = payerIds.filter(
      (id) => (id === EXTERNAL_PAYER_ID && !hasYo) || validPersonIds.has(id)
    )
    if (filtered.length > 0) return filtered
    const yo = people.find((p) => p.name.trim().toLowerCase() === 'yo')
    return [yo ? yo.id : EXTERNAL_PAYER_ID]
  }, [payerIds, people, hasYo])

  const isMultiPayer = effectivePayerIds.length > 1

  const payerContributions: PayerContribution[] = useMemo(() => {
    const personById = new Map(people.map((p) => [p.id, p]))
    if (effectivePayerIds.length === 1) {
      const id = effectivePayerIds[0]
      const name = id === EXTERNAL_PAYER_ID ? 'Yo' : (personById.get(id)?.name ?? 'Yo')
      return [{ personId: id, personName: name, amount: calc.grandTotal }]
    }
    return effectivePayerIds.map((id) => ({
      personId: id,
      personName: id === EXTERNAL_PAYER_ID ? 'Yo' : (personById.get(id)?.name ?? 'Yo'),
      amount: Math.max(0, Math.round(payerAmounts[id] ?? 0)),
    }))
  }, [effectivePayerIds, people, payerAmounts, calc.grandTotal])

  const settlement = useMemo(
    () =>
      calculateSettlement({
        shares: calc.shares,
        payers: payerContributions,
      }),
    [calc.shares, payerContributions]
  )

  const paidDifference = calc.grandTotal - settlement.totalPaid
  const isPaidBalanced = !isMultiPayer || paidDifference === 0

  const assignedItemsCount = useMemo(
    () => validItems.filter((item) => item.assignedPersonIds.length > 0).length,
    [validItems]
  )

  const unassignedItemsCount = validItems.length - assignedItemsCount

  const whatsappMessage = useMemo(
    () => (finalizedSplit ? buildWhatsAppSummary(finalizedSplit) : ''),
    [finalizedSplit]
  )

  // ---- People management ----
  function addPerson(customName?: string) {
    const raw = (customName ?? personInput).trim()
    if (!raw) return
    const alreadyExists = people.some((p) => p.name.toLowerCase() === raw.toLowerCase())
    if (alreadyExists) {
      setValidationError(`"${raw}" ya está en la lista.`)
      return
    }
    const nextPerson: Person = {
      id: createId('p'),
      name: raw,
      colorIndex: people.length % 8,
    }
    setPeople((prev) => [...prev, nextPerson])
    if (raw.toLowerCase() === 'yo') {
      setPayerIds((prev) => {
        if (prev.length === 1 && prev[0] === EXTERNAL_PAYER_ID) {
          return [nextPerson.id]
        }
        return prev.map((id) => (id === EXTERNAL_PAYER_ID ? nextPerson.id : id))
      })
    }
    if (!customName) {
      setPersonInput('')
      personInputRef.current?.focus()
    }
    setValidationError(null)
  }

  function removePerson(personId: string) {
    setPeople((prev) => prev.filter((p) => p.id !== personId))
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        assignedPersonIds: item.assignedPersonIds.filter((id) => id !== personId),
      }))
    )
    setPayerIds((prev) => {
      const next = prev.filter((id) => id !== personId)
      return next.length > 0 ? next : [EXTERNAL_PAYER_ID]
    })
    setPayerAmounts((prev) => {
      const copy = { ...prev }
      delete copy[personId]
      return copy
    })
  }

  // ---- Multi-payer management ----
  function handleTogglePayer(id: string) {
    setValidationError(null)
    const exists = effectivePayerIds.includes(id)
    let nextIds: string[]
    if (exists) {
      if (effectivePayerIds.length <= 1) return // Keep at least 1 payer
      nextIds = effectivePayerIds.filter((pId) => pId !== id)
    } else {
      nextIds = [...effectivePayerIds, id]
    }
    setPayerIds(nextIds)

    if (nextIds.length >= 2) {
      setPayerAmounts((prev) => {
        // When growing from 1 -> 2 payers, pre-split 50/50 cleanly so it's immediately editable & balanced
        if (effectivePayerIds.length === 1 && nextIds.length === 2) {
          return distributeEqually(nextIds, calc.grandTotal)
        }
        const next: Record<string, number> = {}
        let running = 0
        nextIds.forEach((pid, idx) => {
          if (pid === id && !exists) {
            next[pid] = Math.max(0, calc.grandTotal - running)
          } else if (prev[pid] !== undefined) {
            next[pid] = prev[pid]
          } else if (idx === nextIds.length - 1) {
            next[pid] = Math.max(0, calc.grandTotal - running)
          } else {
            next[pid] = 0
          }
          running += next[pid]
        })
        return next
      })
    }
  }

  function handleUpdatePayerAmount(id: string, raw: string) {
    const parsed = parseCLP(raw)
    setValidationError(null)
    setPayerAmounts((prev) => ({
      ...prev,
      [id]: parsed,
    }))
  }

  function handleFillRemainingFor(id: string) {
    const othersTotal = effectivePayerIds
      .filter((pid) => pid !== id)
      .reduce((acc, pid) => acc + Math.max(0, Math.round(payerAmounts[pid] ?? 0)), 0)
    const needed = Math.max(0, calc.grandTotal - othersTotal)
    setPayerAmounts((prev) => ({ ...prev, [id]: needed }))
    setValidationError(null)
  }

  function handleSplitPaidEqually() {
    setPayerAmounts(distributeEqually(effectivePayerIds, calc.grandTotal))
    setValidationError(null)
  }

  // ---- Receipt upload & OCR ----
  async function handleReceiptFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    if (receiptPreviewUrl) {
      URL.revokeObjectURL(receiptPreviewUrl)
    }
    const nextUrl = URL.createObjectURL(file)
    setReceiptPreviewUrl(nextUrl)
    setOcrNotice(null)
    setScannedTotal(null)
    setScannedSubtotal(null)
    setScannedRawText(null)
    setShowRawOcr(false)
    setValidationError(null)
    setOcrProgress({ percent: 5, label: 'Cargando imagen…' })

    try {
      const parsed = await scanReceiptImage(file, (update) => setOcrProgress(update))
      setScannedTotal(parsed.detectedTotal)
      setScannedSubtotal(parsed.detectedSubtotal)
      setScannedRawText(parsed.rawText.trim() || null)

      if (parsed.items.length > 0) {
        setItems(parsed.items)
        if (parsed.detectedTipPercent !== null) {
          setTipPercent(parsed.detectedTipPercent)
        }
        const sumItems = parsed.items.reduce((acc, it) => acc + it.amount, 0)
        const refTotal =
          parsed.detectedSubtotal && parsed.detectedTipPercent
            ? parsed.detectedSubtotal
            : parsed.detectedTotal ?? parsed.detectedSubtotal
        const prodLabel = parsed.items.length === 1 ? 'producto' : 'productos'
        const discTag =
          parsed.detectedDiscountTotal > 0
            ? ` (incluye ${formatCLP(parsed.detectedDiscountTotal)} en descuentos)`
            : ''

        if (refTotal && Math.abs(sumItems - refTotal) <= 50) {
          setOcrNotice(
            `¡Calza exacto! Detectamos ${parsed.items.length} ${prodLabel} (${formatCLP(sumItems)})${discTag}.`
          )
        } else if (refTotal) {
          setOcrNotice(
            `Detectamos ${parsed.items.length} ${prodLabel} (${formatCLP(sumItems)})${discTag}, pero la boleta marca ${formatCLP(refTotal)}. Revisa abajo si falta o sobra alguno.`
          )
        } else {
          setOcrNotice(
            `Detectamos ${parsed.items.length} ${prodLabel}${discTag}. Revisa y corrige cualquier monto o nombre si hace falta.`
          )
        }
      } else {
        setOcrNotice(
          'No logramos leer líneas con precio con claridad en esta foto. Puedes ver la boleta y agregar los productos abajo.'
        )
        if (items.length === 0) {
          setItems([{ id: createId('item'), name: '', amount: 0, assignedPersonIds: [] }])
        }
      }
    } catch {
      setOcrNotice(
        'Ocurrió un problema al escanear la imagen. Puedes agregar o editar los productos manualmente.'
      )
      if (items.length === 0) {
        setItems([{ id: createId('item'), name: '', amount: 0, assignedPersonIds: [] }])
      }
    } finally {
      setOcrProgress(null)
    }
  }

  // ---- Item editing ----
  function addEmptyItem() {
    setItems((prev) => [...prev, { id: createId('item'), name: '', amount: 0, assignedPersonIds: [] }])
    setValidationError(null)
  }

  function updateItemName(itemId: string, name: string) {
    setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, name } : it)))
  }

  function updateItemAmount(itemId: string, rawAmount: string) {
    const amount = parseCLP(rawAmount)
    setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, amount } : it)))
  }

  function removeItem(itemId: string) {
    setItems((prev) => prev.filter((it) => it.id !== itemId))
  }

  // ---- Item assignment ("A dividir") ----
  function togglePersonOnItem(itemId: string, personId: string) {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item
        const exists = item.assignedPersonIds.includes(personId)
        const nextIds = exists
          ? item.assignedPersonIds.filter((id) => id !== personId)
          : [...item.assignedPersonIds, personId]
        return { ...item, assignedPersonIds: nextIds }
      })
    )
    setValidationError(null)
  }

  function toggleAllOnItem(itemId: string) {
    const allIds = people.map((p) => p.id)
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item
        const allSelected = allIds.every((id) => item.assignedPersonIds.includes(id))
        return { ...item, assignedPersonIds: allSelected ? [] : allIds }
      })
    )
    setValidationError(null)
  }

  // ---- Step transitions ----
  function validateSetup(): boolean {
    if (!eventName.trim()) {
      setValidationError('Ingresa el nombre del evento, restaurant o compra para continuar.')
      return false
    }
    if (people.length < 2) {
      setValidationError('Agrega al menos 2 personas para dividir la cuenta.')
      return false
    }
    if (validItems.length === 0) {
      setValidationError('Sube una boleta o agrega al menos un producto con monto mayor a $0.')
      return false
    }
    setValidationError(null)
    return true
  }

  function handleEqualSplit() {
    if (!validateSetup()) return
    setSplitMode('equal')
    boletaFlowDepthRef.current += 1
    setStep('preview')
    nav.pushRoute({
      route: '#split/resumen',
      label: 'Resumen',
      onLeaveBack: () => {
        boletaFlowDepthRef.current = Math.max(0, boletaFlowDepthRef.current - 1)
        setValidationError(null)
        setStep('setup')
      },
      onEnterForward: () => {
        boletaFlowDepthRef.current += 1
        setStep('preview')
      },
    })
  }

  function handleGoToAssign() {
    if (!validateSetup()) return
    setSplitMode('by_item')
    boletaFlowDepthRef.current += 1
    setStep('assign')
    nav.pushRoute({
      route: '#split/asignar',
      label: 'Asignar',
      onLeaveBack: () => {
        boletaFlowDepthRef.current = Math.max(0, boletaFlowDepthRef.current - 1)
        setValidationError(null)
        setStep('setup')
      },
      onEnterForward: () => {
        boletaFlowDepthRef.current += 1
        setStep('assign')
      },
    })
  }

  function handleCalculateDivide() {
    if (unassignedItemsCount > 0) {
      setValidationError(
        `Falta asignar ${unassignedItemsCount} ${
          unassignedItemsCount === 1 ? 'producto' : 'productos'
        }. Selecciona quién lo pidió o toca "Todos".`
      )
      return
    }
    setValidationError(null)
    boletaFlowDepthRef.current += 1
    setStep('preview')
    nav.pushRoute({
      route: '#split/resumen',
      label: 'Resumen',
      onLeaveBack: () => {
        boletaFlowDepthRef.current = Math.max(0, boletaFlowDepthRef.current - 1)
        setValidationError(null)
        setStep('assign')
      },
      onEnterForward: () => {
        boletaFlowDepthRef.current += 1
        setStep('preview')
      },
    })
  }

  function handleMakeChanges() {
    nav.goBack(() => {
      setValidationError(null)
      setStep(splitMode === 'equal' ? 'setup' : 'assign')
    })
  }

  function buildFinalizedBoleta(): SavedSplit {
    const singlePayerId =
      effectivePayerIds.length === 1 && effectivePayerIds[0] !== EXTERNAL_PAYER_ID
        ? effectivePayerIds[0]
        : null

    return {
      id: splitId,
      eventName: eventName.trim(),
      dateISO: editingOriginalDateISO ?? new Date().toISOString(),
      mode: splitMode,
      people,
      items: validItems,
      subtotal: calc.subtotal,
      discountMode,
      discountValue,
      discountAmount: calc.discountAmount,
      tipIncludesDiscount,
      tipPercent,
      tipAmount: calc.tipAmount,
      grandTotal: calc.grandTotal,
      payerPersonId: singlePayerId,
      payers: payerContributions,
      transfers: settlement.transfers,
      shares: settlement.enrichedShares,
      createdAt: Date.now(),
    }
  }

  function clearBoletaForm() {
    if (receiptPreviewUrl) {
      URL.revokeObjectURL(receiptPreviewUrl)
    }
    setSplitId(createId('split'))
    setEventName('')
    setPeople([])
    setPersonInput('')
    setItems([])
    setTipPercent(0)
    setDiscountMode('none')
    setDiscountValue(0)
    setTipIncludesDiscount(false)
    setSplitMode('by_item')
    setPayerIds([EXTERNAL_PAYER_ID])
    setPayerAmounts({})
    setReceiptPreviewUrl(null)
    setOcrNotice(null)
    setScannedTotal(null)
    setScannedSubtotal(null)
    setScannedRawText(null)
    setShowRawOcr(false)
    setValidationError(null)
    setFinalizedSplit(null)
    setCopied(false)
  }

  function handleConfirmReady() {
    if (!isPaidBalanced) {
      setValidationError(
        paidDifference > 0
          ? `Faltan ${formatCLP(paidDifference)} por asignar entre quienes pagaron la cuenta.`
          : `Los pagos ingresados superan el total de la boleta por ${formatCLP(Math.abs(paidDifference))}.`
      )
      return
    }

    const finalized = buildFinalizedBoleta()
    onSplitConfirmed(finalized)

    if (editingHistoryId) {
      const stepsToPop = Math.max(1, boletaFlowDepthRef.current)
      boletaFlowDepthRef.current = 0
      clearBoletaForm()
      setEditingHistoryId(null)
      setEditingOriginalDateISO(null)
      setHistoryReturnId(finalized.id)
      setStep('history')
      nav.popSilently(stepsToPop)
      return
    }

    setFinalizedSplit(finalized)
    setCopied(false)
    setValidationError(null)
    boletaFlowDepthRef.current += 1
    setStep('done')
    nav.pushRoute({
      route: '#split/listo',
      label: 'Listo',
      onLeaveBack: () => {
        boletaFlowDepthRef.current = Math.max(0, boletaFlowDepthRef.current - 1)
        setStep('preview')
      },
      onEnterForward: () => {
        boletaFlowDepthRef.current += 1
        setStep('done')
      },
    })
  }

  function handleDirectSaveBoletaEdit() {
    if (!validateSetup()) return
    if (splitMode === 'by_item' && unassignedItemsCount > 0) {
      setValidationError(
        `Hay ${unassignedItemsCount} ${
          unassignedItemsCount === 1 ? 'producto sin asignar' : 'productos sin asignar'
        }. Toca "Editar lo que pidió cada uno" para asignarlo, o "Cambiar a que todos pagaremos por igual".`
      )
      return
    }
    if (!isPaidBalanced) {
      setValidationError(
        `El total cambió a ${formatCLP(calc.grandTotal)}. Ajusta cuánto pagó cada persona y toca Guardar cambios.`
      )
      boletaFlowDepthRef.current += 1
      setStep('preview')
      nav.pushRoute({
        route: '#split/resumen',
        label: 'Resumen',
        onLeaveBack: () => {
          boletaFlowDepthRef.current = Math.max(0, boletaFlowDepthRef.current - 1)
          setValidationError(null)
          setStep('setup')
        },
        onEnterForward: () => {
          boletaFlowDepthRef.current += 1
          setStep('preview')
        },
      })
      return
    }

    const finalized = buildFinalizedBoleta()
    onSplitConfirmed(finalized)
    const stepsToPop = Math.max(1, boletaFlowDepthRef.current)
    boletaFlowDepthRef.current = 0
    clearBoletaForm()
    setEditingHistoryId(null)
    setEditingOriginalDateISO(null)
    setHistoryReturnId(finalized.id)
    setStep('history')
    nav.popSilently(stepsToPop)
  }

  function handleOpenAddToEventModal() {
    if (!validateSetup()) return
    if (splitMode === 'by_item' && unassignedItemsCount > 0) {
      setValidationError(
        `Hay ${unassignedItemsCount} ${
          unassignedItemsCount === 1 ? 'producto sin asignar' : 'productos sin asignar'
        }. Toca "Editar lo que pidió cada uno" para asignarlo antes de sumar la boleta a un evento.`
      )
      return
    }
    if (!isPaidBalanced) {
      setValidationError(
        `El total cambió a ${formatCLP(calc.grandTotal)}. Ajusta cuánto pagó cada persona antes de sumar a un evento.`
      )
      boletaFlowDepthRef.current += 1
      setStep('preview')
      nav.pushRoute({
        route: '#split/resumen',
        label: 'Resumen',
        onLeaveBack: () => {
          boletaFlowDepthRef.current = Math.max(0, boletaFlowDepthRef.current - 1)
          setValidationError(null)
          setStep('setup')
        },
        onEnterForward: () => {
          boletaFlowDepthRef.current += 1
          setStep('preview')
        },
      })
      return
    }
    setValidationError(null)
    setShowAddToEventModal(true)
  }

  function handleConfirmMergeToEvent(targetEventId?: string | null, newName?: string) {
    const finalizedBoleta = buildFinalizedBoleta()
    const mergedEvent = onMergeBoletaToEvent({
      boleta: finalizedBoleta,
      targetEventId: targetEventId ?? null,
      newEventName: newName,
    })
    setShowAddToEventModal(false)
    const stepsToPop = Math.max(1, boletaFlowDepthRef.current)
    boletaFlowDepthRef.current = 0
    clearBoletaForm()
    setEditingHistoryId(null)
    setEditingOriginalDateISO(null)
    setHistoryReturnId(mergedEvent.id)
    setStep('history')
    nav.popSilently(stepsToPop, {
      route: `#split/historial/${encodeURIComponent(mergedEvent.id)}`,
      label: 'Detalle',
    })
  }

  function exitHistoryEditToDetail(returnId: string | null) {
    boletaFlowDepthRef.current = 0
    clearBoletaForm()
    setShowAddToEventModal(false)
    setEditingEventoSplit(null)
    setEditingHistoryId(null)
    setEditingOriginalDateISO(null)
    setHistoryReturnId(returnId)
    setStep('history')
  }

  function handleCancelHistoryEdit() {
    const returnId = editingHistoryId
    nav.goBack(() => exitHistoryEditToDetail(returnId))
  }

  function handleEventoEditSaved(savedId: string, extraSteps = 0) {
    const stepsToPop = Math.max(1, boletaFlowDepthRef.current) + extraSteps
    boletaFlowDepthRef.current = 0
    setEditingEventoSplit(null)
    setEditingHistoryId(null)
    setEditingOriginalDateISO(null)
    setHistoryReturnId(savedId)
    setStep('history')
    nav.popSilently(stepsToPop)
  }

  function handleStartNewSplit() {
    const depthToPop = boletaFlowDepthRef.current
    boletaFlowDepthRef.current = 0
    clearBoletaForm()
    setEditingHistoryId(null)
    setEditingOriginalDateISO(null)
    setStep('setup')
    if (depthToPop > 0) {
      nav.popSilently(depthToPop)
    }
  }

  function handleOpenHistory() {
    setHistoryReturnId(null)
    setStep('history')
    nav.pushRoute({
      route: '#split/historial',
      label: 'Historial',
      onLeaveBack: () => {
        setHistoryReturnId(null)
        setStep('setup')
      },
      onEnterForward: () => {
        setHistoryReturnId(null)
        setStep('history')
      },
    })
  }

  function handleSelectHistoryId(
    id: string | null,
    mode: 'push' | 'back' | 'silentPop' | 'replace' = 'push'
  ) {
    if (mode === 'back') {
      nav.goBack(() => setHistoryReturnId(null))
      return
    }
    if (mode === 'silentPop') {
      setHistoryReturnId(null)
      nav.popSilently(1)
      return
    }
    if (mode === 'replace') {
      setHistoryReturnId(id)
      if (id) {
        nav.replaceCurrentRoute(`#split/historial/${encodeURIComponent(id)}`)
      }
      return
    }
    setHistoryReturnId(id)
    if (id) {
      nav.pushRoute({
        route: `#split/historial/${encodeURIComponent(id)}`,
        label: 'Detalle',
        onLeaveBack: () => setHistoryReturnId(null),
        onEnterForward: () => setHistoryReturnId(id),
      })
    }
  }

  async function handleCopyWhatsApp() {
    if (!whatsappMessage) return
    const ok = await copyToClipboard(whatsappMessage)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2400)
    }
  }

  const handleClearInitialEvento = useCallback(() => {
    setEditingEventoSplit(null)
  }, [])

  function handleEditFromHistory(split: SavedSplit) {
    boletaFlowDepthRef.current = 1
    setEditingHistoryId(split.id)
    setEditingOriginalDateISO(split.dateISO ?? null)
    setHistoryReturnId(split.id)

    nav.pushRoute({
      route: `#split/editar/${encodeURIComponent(split.id)}`,
      label: 'Editar',
      onLeaveBack: () => exitHistoryEditToDetail(split.id),
    })

    if (split.kind === 'evento') {
      setEditingEventoSplit(split)
      setSplitKind('evento')
      setEventoInSetup(true)
      setValidationError(null)
      setStep('setup')
      return
    }

    // Hydrate Boleta state for editing (keeping original split.id so saving updates in-place)
    setSplitId(split.id)
    setEventName(split.eventName)
    setPeople(split.people.map((p) => ({ ...p })))
    setPersonInput('')
    setItems(
      split.items.map((it) => ({
        ...it,
        assignedPersonIds: [...it.assignedPersonIds],
      }))
    )
    setTipPercent(split.tipPercent)
    setDiscountMode(split.discountMode ?? 'none')
    setDiscountValue(split.discountValue ?? 0)
    setTipIncludesDiscount(split.tipIncludesDiscount ?? false)
    setSplitMode(split.mode)

    const loadedPayers = split.payers.filter((p) => p.amount > 0)
    if (loadedPayers.length > 0) {
      setPayerIds(loadedPayers.map((p) => p.personId))
      const amountsMap: Record<string, number> = {}
      for (const p of loadedPayers) {
        amountsMap[p.personId] = p.amount
      }
      setPayerAmounts(amountsMap)
    } else if (split.payerPersonId) {
      setPayerIds([split.payerPersonId])
      setPayerAmounts({})
    } else {
      setPayerIds([EXTERNAL_PAYER_ID])
      setPayerAmounts({})
    }

    setReceiptPreviewUrl(null)
    setOcrNotice(null)
    setScannedTotal(null)
    setScannedSubtotal(null)
    setScannedRawText(null)
    setShowRawOcr(false)
    setValidationError(null)
    setFinalizedSplit(null)
    setCopied(false)
    setSplitKind('boleta')
    setStep('setup')
  }

  // ========================================================================
  // HISTORY VIEW: Saved divisions (Boleta & Evento)
  // ========================================================================
  if (step === 'history') {
    return (
      <SplitHistoryView
        splits={savedSplits}
        activeEvents={activeEvents}
        closedEventsCount={closedEventsCount}
        selectedId={historyReturnId}
        onSelectId={handleSelectHistoryId}
        onBack={() =>
          nav.goBack(() => {
            setHistoryReturnId(null)
            setStep('setup')
          })
        }
        onEditSplit={handleEditFromHistory}
        onDeleteSplit={onDeleteSplit}
        onMergeBoletaToEvent={onMergeBoletaToEvent}
      />
    )
  }

  // ========================================================================
  // STEP 1: SETUP (Evento + Personas + Boleta editable + Todos por igual / A dividir)
  // ========================================================================
  if (step === 'setup') {
    const isEditingBoleta = Boolean(editingHistoryId && splitKind === 'boleta')
    const canProceed = eventName.trim().length > 0 && people.length >= 2 && validItems.length > 0
    const hasAnythingToClear = Boolean(
      eventName.trim() ||
        people.length > 0 ||
        items.length > 0 ||
        receiptPreviewUrl ||
        ocrNotice ||
        tipPercent > 0 ||
        discountMode !== 'none'
    )

    return (
      <>
        {!editingHistoryId && (splitKind === 'boleta' || eventoInSetup) && (
          <>
            <div className="page-intro">
              <h1 className="page-title">Dividir cuentas</h1>
              {splitKind === 'boleta' && hasAnythingToClear && (
                <button
                  id="clear-split-btn"
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleStartNewSplit}
                  aria-label="Limpiar formulario"
                >
                  <RotateCcw size={14} />
                  Limpiar
                </button>
              )}
            </div>

            {/* Selector: Boleta vs Evento */}
            <div className="kind-switcher" role="tablist" aria-label="Tipo de división">
              <button
                id="kind-boleta-tab"
                type="button"
                role="tab"
                aria-selected={splitKind === 'boleta'}
                className={`kind-tab ${splitKind === 'boleta' ? 'is-active' : ''}`}
                onClick={() => {
                  setSplitKind('boleta')
                  setValidationError(null)
                }}
              >
                <span className="kind-tab-top">
                  <ReceiptText size={16} />
                  Boleta
                </span>
                <span className="kind-tab-sub">Una sola cuenta</span>
              </button>
              <button
                id="kind-evento-tab"
                type="button"
                role="tab"
                aria-selected={splitKind === 'evento'}
                className={`kind-tab ${splitKind === 'evento' ? 'is-active' : ''}`}
                onClick={() => {
                  setSplitKind('evento')
                  setEventoInSetup(true)
                  setValidationError(null)
                }}
              >
                <span className="kind-tab-top">
                  <CalendarRange size={16} />
                  Evento
                </span>
                <span className="kind-tab-sub">Varias compras</span>
              </button>
            </div>

            <p className="kind-hint">
              {splitKind === 'boleta'
                ? 'Ideal para dividir pagos puntuales (restaurant, bar, delivery).'
                : 'Ideal para asados, juntas o viajes donde varias personas hacen compras y hay que cuadrar las cuentas.'}
            </p>
          </>
        )}

        {isEditingBoleta && (
          <div className="step-nav-bar">
            <button
              id="boleta-cancel-edit-top-btn"
              type="button"
              className="back-link"
              onClick={handleCancelHistoryEdit}
            >
              <ArrowLeft size={17} />
              Cancelar
            </button>
            <span className="pill-status">Editando boleta</span>
          </div>
        )}

        {splitKind === 'evento' ? (
          <EventoSplitView
            onSplitConfirmed={onSplitConfirmed}
            onGoToDebtors={onGoToDebtors}
            onGoToMyDebts={onGoToMyDebts}
            onStepChange={setEventoInSetup}
            initialSplit={editingEventoSplit}
            onClearInitialSplit={handleClearInitialEvento}
            isEditingHistory={Boolean(editingHistoryId)}
            onCancelHistoryEdit={handleCancelHistoryEdit}
            onHistoryEditSaved={handleEventoEditSaved}
            suggestedPeople={historyPeopleNames}
            historyCount={savedSplits.length}
            onOpenHistory={handleOpenHistory}
          />
        ) : (
          <>
            {/* 1. Name */}
        <section className="card" aria-labelledby="section-event">
          <div className="section-header">
            <div className="section-step">
              <span className="step-dot">1</span>
              <h2 id="section-event" className="section-title">
                Nombre
              </h2>
            </div>
          </div>

          <input
            id="event-name-input"
            type="text"
            className="field-input"
            placeholder="Ej: Bar, restaurant, delivery, compra…"
            value={eventName}
            onChange={(e) => {
              setEventName(e.target.value)
              if (validationError) setValidationError(null)
            }}
            autoComplete="off"
          />
        </section>

        {/* 2. People list */}
        <section className="card" aria-labelledby="section-people">
          <div className="section-header">
            <div className="section-step">
              <span className="step-dot">2</span>
              <h2 id="section-people" className="section-title">
                ¿Quiénes participan?
              </h2>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {!hasYo && (
                <button type="button" className="quick-pill" onClick={() => addPerson('Yo')}>
                  <Plus size={12} />
                  Agregarme (“Yo”)
                </button>
              )}
              {people.length > 0 && (
                <span className="section-meta tabular">
                  {people.length} {people.length === 1 ? 'pers.' : 'pers.'}
                </span>
              )}
            </div>
          </div>

          <form
            className="input-row"
            onSubmit={(e) => {
              e.preventDefault()
              addPerson()
            }}
          >
            <input
              ref={personInputRef}
              id="person-name-input"
              type="text"
              className="field-input"
              placeholder="Nombre (ej: Camila, Diego…)"
              value={personInput}
              onChange={(e) => setPersonInput(e.target.value)}
              onFocus={() => {
                if (personBlurTimerRef.current !== null) {
                  window.clearTimeout(personBlurTimerRef.current)
                  personBlurTimerRef.current = null
                }
                setPersonInputFocused(true)
              }}
              onBlur={() => {
                personBlurTimerRef.current = window.setTimeout(() => {
                  setPersonInputFocused(false)
                }, 150)
              }}
              autoComplete="off"
            />
            <button
              id="add-person-btn"
              type="submit"
              className="btn btn-primary btn-icon"
              aria-label="Agregar persona"
              disabled={!personInput.trim()}
            >
              <Plus size={18} />
            </button>
          </form>

          {personInputFocused &&
            (() => {
              const addedKeys = new Set(people.map((p) => normalizeName(p.name)))
              const q = normalizeName(personInput)
              const filtered = historyPeopleNames
                .filter((name) => {
                  const k = normalizeName(name)
                  if (!k || k === 'yo' || addedKeys.has(k)) return false
                  return !q || k.includes(q)
                })
                .slice(0, 6)
              if (filtered.length === 0) return null
              return (
                <div className="history-people-suggest" aria-label="Personas frecuentes">
                  <span className="suggest-label">Frecuentes:</span>
                  {filtered.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="suggest-person-pill"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        addPerson(name)
                        setPersonInput('')
                        personInputRef.current?.focus()
                      }}
                    >
                      <Plus size={11} />
                      {name}
                    </button>
                  ))}
                </div>
              )
            })()}

          {people.length > 0 && (
            <div className="chips-wrap" role="list" aria-label="Personas en la cuenta">
              {people.map((person) => (
                <div key={person.id} className="person-chip" role="listitem">
                  <span className={`person-avatar avatar-c${person.colorIndex}`}>
                    {getInitials(person.name)}
                  </span>
                  <span>{person.name}</span>
                  <button
                    type="button"
                    className="chip-remove"
                    onClick={() => removePerson(person.id)}
                    aria-label={`Quitar a ${person.name}`}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 3. Receipt photo + editable scanned items */}
        <section className="card" aria-labelledby="section-receipt">
          <div className="section-header">
            <div className="section-step">
              <span className="step-dot">3</span>
              <h2 id="section-receipt" className="section-title">
                Boleta y productos
              </h2>
            </div>
            {validItems.length > 0 && (
              <span className="section-meta tabular">
                {validItems.length} {validItems.length === 1 ? 'ítem' : 'ítems'}
              </span>
            )}
          </div>

          <input
            ref={fileInputRef}
            id="receipt-file-input"
            type="file"
            accept="image/*"
            className="sr-only-input"
            onChange={handleReceiptFileChange}
          />

          {ocrProgress ? (
            <div className="ocr-progress-box" role="status" aria-live="polite">
              <div className="ocr-progress-top">
                <span>{ocrProgress.label}</span>
                <span className="tabular">{ocrProgress.percent}%</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${ocrProgress.percent}%` }} />
              </div>
            </div>
          ) : receiptPreviewUrl ? (
            <div className="receipt-thumb-bar">
              <div className="receipt-thumb-left">
                <img
                  src={receiptPreviewUrl}
                  alt="Vista previa de boleta"
                  className="receipt-thumb-img"
                />
                <div className="receipt-thumb-text">
                  <span className="receipt-thumb-title">Boleta cargada</span>
                  <span className="receipt-thumb-sub">Edita abajo si algo se leyó distinto</span>
                </div>
              </div>
              <div className="input-row">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setShowPhotoModal(true)}
                >
                  <Eye size={14} />
                  Ver
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Subir otra boleta"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
          ) : (
            <label htmlFor="receipt-file-input" className="upload-zone">
              <span className="upload-icon-circle">
                <Camera size={18} />
              </span>
              <span className="upload-text">
                <span className="upload-title">Subir foto de la boleta</span>
                <span className="upload-desc">Foto o galería · escaneo automático</span>
              </span>
            </label>
          )}

          {ocrNotice && (
            <div className="inline-alert is-info" style={{ flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, width: '100%' }}>
                <Sparkles size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span style={{ flex: 1 }}>{ocrNotice}</span>
                {scannedRawText && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ minHeight: 24, padding: '0 6px', fontSize: '0.72rem', flexShrink: 0 }}
                    onClick={() => setShowRawOcr((prev) => !prev)}
                  >
                    {showRawOcr ? 'Ocultar' : 'Ver texto'}
                  </button>
                )}
              </div>
              {showRawOcr && scannedRawText && (
                <pre className="ocr-raw-box" aria-label="Texto leído por la cámara">
                  {scannedRawText}
                </pre>
              )}
            </div>
          )}

          {items.length > 0 && (
            <div className="items-list" aria-label="Productos de la boleta">
              {items.map((item, idx) => (
                <div key={item.id} className="receipt-item-row">
                  <input
                    type="text"
                    className="item-input"
                    placeholder={`Producto ${idx + 1}`}
                    value={item.name}
                    onChange={(e) => updateItemName(item.id, e.target.value)}
                    aria-label={`Nombre del producto ${idx + 1}`}
                  />
                  <div className="price-input-wrap">
                    <span className="price-prefix">$</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      className="item-input price-input"
                      placeholder="0"
                      value={item.amount > 0 ? formatCLPNumber(item.amount) : ''}
                      onChange={(e) => updateItemAmount(item.id, e.target.value)}
                      aria-label={`Monto en pesos del producto ${idx + 1}`}
                    />
                  </div>
                  <button
                    type="button"
                    className="delete-row-btn"
                    onClick={() => removeItem(item.id)}
                    aria-label={`Eliminar ${item.name || 'producto'}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="receipt-helper-row">
            <button
              id="add-item-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={addEmptyItem}
            >
              <Plus size={14} />
              Agregar producto
            </button>
          </div>

          {validItems.length > 0 && (
            <>
              <div className="tip-bar">
                <span className="tip-label">Propina</span>
                <div className="segmented-control" role="group" aria-label="Propina">
                  {[0, 10, 15].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`seg-btn ${tipPercent === pct ? 'is-active' : ''}`}
                      onClick={() => setTipPercent(pct)}
                    >
                      {pct === 0 ? 'Sin' : `${pct}%`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tip-bar">
                <span className="tip-label">Descuento</span>
                <div className="segmented-control" role="group" aria-label="Tipo de descuento">
                  {(
                    [
                      ['none', 'Sin'],
                      ['percent', '%'],
                      ['amount', '$'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      id={`discount-mode-${mode}`}
                      type="button"
                      className={`seg-btn ${discountMode === mode ? 'is-active' : ''}`}
                      onClick={() => {
                        setDiscountMode(mode)
                        if (mode === 'none') {
                          setDiscountValue(0)
                        } else if (mode === 'percent' && (discountMode !== 'percent' || discountValue === 0)) {
                          setDiscountValue(discountValue > 0 && discountValue <= 100 ? discountValue : 20)
                        } else if (mode === 'amount' && discountMode !== 'amount') {
                          setDiscountValue(0)
                        }
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {discountMode !== 'none' && (
                <div className="discount-panel">
                  {discountMode === 'percent' ? (
                    <div className="discount-input-row">
                      {[10, 20, 30, 40].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          className={`discount-chip tabular ${discountValue === pct ? 'is-active' : ''}`}
                          onClick={() => setDiscountValue(pct)}
                        >
                          {pct}%
                        </button>
                      ))}
                      <div className="discount-pct-wrap">
                        <input
                          id="discount-percent-input"
                          type="text"
                          inputMode="numeric"
                          className="discount-pct-input tabular"
                          placeholder="0"
                          value={discountValue > 0 ? String(discountValue) : ''}
                          onChange={(e) => {
                            const raw = parseCLP(e.target.value)
                            setDiscountValue(Math.min(100, raw))
                          }}
                          aria-label="Porcentaje de descuento"
                        />
                        <span className="discount-pct-suffix">%</span>
                      </div>
                    </div>
                  ) : (
                    <div className="price-input-wrap">
                      <span className="price-prefix">$</span>
                      <input
                        id="discount-amount-input"
                        type="text"
                        inputMode="numeric"
                        className="item-input price-input"
                        placeholder="Monto del descuento"
                        value={discountValue > 0 ? formatCLPNumber(discountValue) : ''}
                        onChange={(e) => setDiscountValue(parseCLP(e.target.value))}
                        aria-label="Monto del descuento en pesos"
                      />
                    </div>
                  )}

                  <div className="discount-tip-row">
                    <span className="discount-tip-label">
                      ¿La propina también está incluida en el descuento?
                    </span>
                    <div className="segmented-control" role="group" aria-label="Propina incluye descuento">
                      <button
                        id="tip-disc-no"
                        type="button"
                        className={`seg-btn ${!tipIncludesDiscount ? 'is-active' : ''}`}
                        style={{ padding: '0 10px' }}
                        onClick={() => setTipIncludesDiscount(false)}
                      >
                        No
                      </button>
                      <button
                        id="tip-disc-yes"
                        type="button"
                        className={`seg-btn ${tipIncludesDiscount ? 'is-active' : ''}`}
                        style={{ padding: '0 10px' }}
                        onClick={() => setTipIncludesDiscount(true)}
                      >
                        Sí
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="totals-summary">
                {(calc.discountAmount > 0 || tipPercent > 0) && (
                  <div className="totals-line">
                    <span>Subtotal</span>
                    <span className="tabular">{formatCLP(calc.subtotal)}</span>
                  </div>
                )}
                {calc.discountAmount > 0 && (
                  <div className="totals-line totals-discount">
                    <span>
                      Descuento{discountMode === 'percent' && discountValue > 0 ? ` (${discountValue}%)` : ''}
                    </span>
                    <span className="tabular">-{formatCLP(calc.discountAmount)}</span>
                  </div>
                )}
                {tipPercent > 0 && (
                  <div className="totals-line">
                    <span>
                      Propina ({tipPercent}%
                      {calc.discountAmount > 0
                        ? tipIncludesDiscount
                          ? ' · con dcto'
                          : ' · precio original'
                        : ''}
                      )
                    </span>
                    <span className="tabular">{formatCLP(calc.tipAmount)}</span>
                  </div>
                )}
                <div className="totals-line totals-grand">
                  <span>Total boleta</span>
                  <span className="tabular">{formatCLP(calc.grandTotal)}</span>
                </div>
                {(() => {
                  const target = scannedTotal ?? scannedSubtotal
                  if (!target) return null
                  const compareVal =
                    scannedTotal !== null
                      ? calc.grandTotal
                      : calc.subtotal
                  const diff = target - compareVal
                  const matches = Math.abs(diff) <= 10 || (scannedSubtotal !== null && Math.abs(scannedSubtotal - calc.subtotal) <= 10)
                  return (
                    <div className={`total-match-row ${matches ? 'is-ok' : 'is-diff'}`}>
                      <span>
                        {matches
                          ? '✓ Calza exacto con la boleta'
                          : diff > 0
                            ? `Boleta marca ${formatCLP(target)} · Faltan ${formatCLP(diff)}`
                            : `Boleta marca ${formatCLP(target)} · Sobran ${formatCLP(Math.abs(diff))}`}
                      </span>
                      <span className="tabular">{formatCLP(target)}</span>
                    </div>
                  )
                })()}
              </div>
            </>
          )}
        </section>

        {validationError && (
          <div className="inline-alert is-warning" role="alert">
            <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{validationError}</span>
          </div>
        )}

        {/* Primary Split Actions */}
        {isEditingBoleta ? (
          <>
            <div className="action-pair">
              <button
                id="boleta-cancel-edit-btn"
                type="button"
                className="btn btn-secondary"
                onClick={handleCancelHistoryEdit}
              >
                <ArrowLeft size={16} />
                Cancelar
              </button>
              <button
                id="boleta-save-edit-btn"
                type="button"
                className="btn btn-primary"
                onClick={handleDirectSaveBoletaEdit}
              >
                <Check size={17} />
                Guardar cambios
              </button>
            </div>

            <button
              id="boleta-add-to-event-btn"
              type="button"
              className="merge-event-btn"
              onClick={handleOpenAddToEventModal}
            >
              <CalendarRange size={15} />
              <span>Sumar a un evento</span>
            </button>

            <div className="edit-history-alt-links">
              <button
                id="go-to-divide-btn"
                type="button"
                className="edit-history-alt-btn"
                onClick={handleGoToAssign}
              >
                <span>Editar lo que pidió cada uno</span>
                <ArrowRight size={14} />
              </button>
              <button
                id="split-equal-btn"
                type="button"
                className="edit-history-alt-btn"
                onClick={handleEqualSplit}
              >
                <Users size={14} />
                <span>Cambiar a que todos pagaremos por igual</span>
              </button>
            </div>

            {showAddToEventModal && (
              <AddBoletaToEventModal
                boletaName={eventName}
                boletaTotal={calc.grandTotal}
                activeEvents={activeEvents}
                closedEventsCount={closedEventsCount}
                onClose={() => setShowAddToEventModal(false)}
                onSelectEvent={(eventId) => handleConfirmMergeToEvent(eventId)}
                onCreateEvent={(newName) => handleConfirmMergeToEvent(null, newName)}
              />
            )}
          </>
        ) : (
          <>
            <div className="action-pair">
              <button
                id="split-equal-btn"
                type="button"
                className="btn btn-secondary"
                onClick={handleEqualSplit}
                disabled={!canProceed && Boolean(ocrProgress)}
              >
                <Users size={17} />
                Todos por igual
              </button>
              <button
                id="go-to-divide-btn"
                type="button"
                className="btn btn-primary"
                onClick={handleGoToAssign}
                disabled={!canProceed && Boolean(ocrProgress)}
              >
                A dividir
                <ArrowRight size={17} />
              </button>
            </div>

            <button
              id="open-split-history-btn"
              type="button"
              className="history-entry-btn"
              onClick={handleOpenHistory}
            >
              <History size={15} />
              <span>Historial de cuentas</span>
              {savedSplits.length > 0 && (
                <span className="tab-count-pill tabular">{savedSplits.length}</span>
              )}
            </button>
          </>
        )}

            {/* Receipt Photo Lightbox Modal */}
            {showPhotoModal && receiptPreviewUrl && (
              <div
                className="modal-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label="Foto de la boleta"
                onClick={() => setShowPhotoModal(false)}
              >
                <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-header">
                    <span className="section-title">Foto de la boleta</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setShowPhotoModal(false)}
                    >
                      Cerrar
                    </button>
                  </div>
                  <div className="modal-body">
                    <img src={receiptPreviewUrl} alt="Boleta completa" />
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </>
    )
  }

  // ========================================================================
  // STEP 2: ASSIGN ITEMS ("A dividir" -> button "Dívide")
  // ========================================================================
  if (step === 'assign') {
    const allAssigned = unassignedItemsCount === 0

    return (
      <>
        <div className="step-nav-bar">
          <button
            type="button"
            className="back-link"
            onClick={() =>
              nav.goBack(() => {
                setValidationError(null)
                setStep('setup')
              })
            }
          >
            <ArrowLeft size={17} />
            Editar boleta
          </button>

          <span className={`assign-progress-pill tabular ${allAssigned ? 'is-complete' : ''}`}>
            {assignedItemsCount}/{validItems.length} asignados
          </span>
        </div>

        <div className="page-intro">
          <div>
            <h1 className="page-title">¿Quién pidió qué?</h1>
            <p className="page-subtitle">
              {eventName} · Toca una, varias personas o “Todos” en cada producto.
            </p>
          </div>
        </div>

        {validItems.map((item) => {
          const selectedCount = item.assignedPersonIds.length
          const isAllSelected =
            people.length > 0 && people.every((p) => item.assignedPersonIds.includes(p.id))
          const perPersonPreview =
            selectedCount > 1 ? Math.round(item.amount / selectedCount) : null

          return (
            <article
              key={item.id}
              className={`assign-card ${selectedCount === 0 ? 'is-unassigned' : ''}`}
            >
              <div className="assign-card-top">
                <div>
                  <div className="assign-item-name">{item.name}</div>
                  <div className="assign-item-sub tabular">
                    {selectedCount === 0
                      ? 'Sin asignar'
                      : isAllSelected
                        ? `Todos (${people.length}) · ${formatCLP(Math.round(item.amount / people.length))} c/u`
                        : perPersonPreview !== null
                          ? `${selectedCount} personas · ${formatCLP(perPersonPreview)} c/u`
                          : '1 persona'}
                  </div>
                </div>
                <span className="assign-item-price tabular">{formatCLP(item.amount)}</span>
              </div>

              <div className="selector-grid">
                <button
                  type="button"
                  className={`person-toggle person-toggle-all ${isAllSelected ? 'is-selected' : ''}`}
                  onClick={() => toggleAllOnItem(item.id)}
                  aria-pressed={isAllSelected}
                >
                  <Users size={14} />
                  Todos
                </button>

                {people.map((person) => {
                  const selected = item.assignedPersonIds.includes(person.id)
                  return (
                    <button
                      key={person.id}
                      type="button"
                      className={`person-toggle ${selected ? 'is-selected' : ''}`}
                      onClick={() => togglePersonOnItem(item.id, person.id)}
                      aria-pressed={selected}
                    >
                      <span className={`person-avatar avatar-c${person.colorIndex}`}>
                        {selected ? <Check size={12} strokeWidth={3} /> : getInitials(person.name)}
                      </span>
                      {person.name}
                    </button>
                  )
                })}
              </div>
            </article>
          )
        })}

        {validationError && (
          <div className="inline-alert is-warning" role="alert">
            <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{validationError}</span>
          </div>
        )}

        <button
          id="calculate-divide-btn"
          type="button"
          className="btn btn-primary btn-block"
          onClick={handleCalculateDivide}
        >
          Divide
          <ArrowRight size={18} />
        </button>
      </>
    )
  }

  // ========================================================================
  // STEP 3: PREVIEW PER PERSON (Multi-payer support + "Hacer cambios" & "Listo")
  // ========================================================================
  if (step === 'preview') {
    const personById = new Map(people.map((p) => [p.id, p]))
    const previewSplitForCount: SavedSplit = {
      id: splitId,
      eventName: eventName.trim(),
      dateISO: new Date().toISOString(),
      mode: splitMode,
      people,
      items: validItems,
      subtotal: calc.subtotal,
      discountMode,
      discountValue,
      discountAmount: calc.discountAmount,
      tipIncludesDiscount,
      tipPercent,
      tipAmount: calc.tipAmount,
      grandTotal: calc.grandTotal,
      payerPersonId:
        effectivePayerIds.length === 1 && effectivePayerIds[0] !== EXTERNAL_PAYER_ID
          ? effectivePayerIds[0]
          : null,
      payers: payerContributions,
      transfers: settlement.transfers,
      shares: settlement.enrichedShares,
      createdAt: Date.now(),
    }
    const debtorsToCreateCount = selectDebtorTransfers(previewSplitForCount).length
    const myDebtsToCreateCount = selectMyDebtTransfers(previewSplitForCount).length

    return (
      <>
        <div className="page-intro">
          <div>
            <h1 className="page-title">Resumen por persona</h1>
            <p className="page-subtitle">Revisa cuánto le toca a cada uno antes de confirmar.</p>
          </div>
        </div>

        <section className="hero-summary">
          <span className="hero-event-tag">{eventName}</span>
          <div className="hero-total-row">
            <span className="hero-total-amount tabular">{formatCLP(calc.grandTotal)}</span>
            <span className="hero-mode-label">
              {splitMode === 'equal' ? 'Todos por igual' : 'Por consumo'}
            </span>
          </div>
          {(calc.discountAmount > 0 || calc.tipAmount > 0) && (
            <span className="hero-mode-label tabular">
              Subtotal {formatCLP(calc.subtotal)}
              {calc.discountAmount > 0 ? ` − dcto ${formatCLP(calc.discountAmount)}` : ''}
              {calc.tipAmount > 0 ? ` + propina ${tipPercent}% (${formatCLP(calc.tipAmount)})` : ''}
            </span>
          )}
        </section>

        {/* Per-person cards */}
        {settlement.enrichedShares.map((share) => {
          const isSinglePayer = !isMultiPayer && share.paidAmount > 0
          const isCreditor = isMultiPayer && share.netBalance > 0
          const isDebtor = isMultiPayer && share.netBalance < 0
          const isSettled = isMultiPayer && share.netBalance === 0

          return (
            <article key={share.personId} className="person-share-card">
              <div className="person-share-head">
                <div className="person-share-identity">
                  <span className={`person-avatar person-avatar-lg avatar-c${share.colorIndex}`}>
                    {getInitials(share.personName)}
                  </span>
                  <div>
                    <div className="person-share-name">{share.personName}</div>
                    {isSinglePayer && <span className="payer-badge">Pagó la cuenta</span>}
                    {isMultiPayer && share.paidAmount > 0 && (
                      <span className="payer-badge tabular">
                        Pagó {formatCLP(share.paidAmount)}
                      </span>
                    )}
                  </div>
                </div>

                {isMultiPayer ? (
                  <div className="net-col">
                    <span
                      className={`net-label ${
                        isCreditor ? 'is-credit' : isDebtor ? 'is-debt' : ''
                      }`}
                    >
                      {isCreditor ? 'Le deben' : isDebtor ? 'Debe transferir' : 'Al día'}
                    </span>
                    <span className="person-share-amount tabular">
                      {isSettled ? '$0' : formatCLP(Math.abs(share.netBalance))}
                    </span>
                  </div>
                ) : (
                  <span className="person-share-amount tabular">{formatCLP(share.total)}</span>
                )}
              </div>

              {splitMode === 'by_item' ? (
                <div className="share-items-list">
                  {share.items.length === 0 ? (
                    <div className="share-item-line">
                      <span>Sin consumos asignados</span>
                      <span className="tabular">$0</span>
                    </div>
                  ) : (
                    share.items.map((it) => (
                      <div key={it.itemId} className="share-item-line">
                        <span className="share-item-left">
                          <span>{it.name}</span>
                          {it.sharedWithCount > 1 && (
                            <span className="share-fraction">1/{it.sharedWithCount}</span>
                          )}
                        </span>
                        <span className="tabular">{formatCLP(it.shareAmount)}</span>
                      </div>
                    ))
                  )}
                  {(share.discount ?? 0) > 0 && (
                    <div className="share-item-line totals-discount">
                      <span>
                        Descuento
                        {discountMode === 'percent' && discountValue > 0 ? ` (${discountValue}%)` : ''}
                      </span>
                      <span className="tabular">-{formatCLP(share.discount!)}</span>
                    </div>
                  )}
                  {share.tip > 0 && (
                    <div className="share-item-line">
                      <span>Propina ({tipPercent}%)</span>
                      <span className="tabular">{formatCLP(share.tip)}</span>
                    </div>
                  )}
                  {isMultiPayer && (
                    <div className="share-item-line share-paid-line">
                      <span>Consumo total</span>
                      <span className="tabular">{formatCLP(share.total)}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="share-items-list">
                  <div className="share-item-line">
                    <span>Parte igual entre {people.length} personas</span>
                    <span className="tabular">{formatCLP(share.total)}</span>
                  </div>
                </div>
              )}
            </article>
          )
        })}

        {/* Who paid? Supports 1 or multiple payers with custom CLP contributions */}
        <section className="payer-selector-box" aria-labelledby="section-payers">
          <div className="section-header">
            <span id="section-payers" className="section-title">
              ¿Quién(es) pagaron la cuenta?
            </span>
            <span className="section-meta">
              {isMultiPayer ? `${effectivePayerIds.length} pagadores` : '1 pagador'}
            </span>
          </div>
          <p className="payer-hint">
            Toca una o varias personas. Si pagaron entre varios, ingresa cuánto puso cada uno para
            ajustar el resultado.
          </p>

          <div className="selector-grid">
            {!hasYo && (
              <button
                type="button"
                className={`person-toggle person-toggle-all ${
                  effectivePayerIds.includes(EXTERNAL_PAYER_ID) ? 'is-selected' : ''
                }`}
                onClick={() => handleTogglePayer(EXTERNAL_PAYER_ID)}
                aria-pressed={effectivePayerIds.includes(EXTERNAL_PAYER_ID)}
              >
                {effectivePayerIds.includes(EXTERNAL_PAYER_ID) && <Check size={13} strokeWidth={3} />}
                Yo (no estoy en lista)
              </button>
            )}
            {people.map((person) => {
              const selected = effectivePayerIds.includes(person.id)
              return (
                <button
                  key={person.id}
                  type="button"
                  className={`person-toggle ${selected ? 'is-selected' : ''}`}
                  onClick={() => handleTogglePayer(person.id)}
                  aria-pressed={selected}
                >
                  <span className={`person-avatar avatar-c${person.colorIndex}`}>
                    {selected ? <Check size={12} strokeWidth={3} /> : getInitials(person.name)}
                  </span>
                  {person.name}
                </button>
              )
            })}
          </div>

          {isMultiPayer && (
            <div className="payer-amounts-list">
              <div className="section-header">
                <span className="tip-label">¿Cuánto pagó cada uno?</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleSplitPaidEqually}
                >
                  Partes iguales
                </button>
              </div>

              {effectivePayerIds.map((pid) => {
                const person = personById.get(pid)
                const label = pid === EXTERNAL_PAYER_ID ? 'Yo' : (person?.name ?? 'Yo')
                const colorIdx = person?.colorIndex ?? 0
                const amount = payerAmounts[pid] ?? 0

                return (
                  <div key={pid} className="payer-amount-row">
                    <div className="payer-amount-person">
                      <span className={`person-avatar avatar-c${colorIdx}`}>
                        {getInitials(label)}
                      </span>
                      <span className="payer-amount-name">{label}</span>
                    </div>
                    <div className="price-input-wrap">
                      <span className="price-prefix">$</span>
                      <input
                        id={`payer-amount-${pid}`}
                        type="text"
                        inputMode="numeric"
                        className="item-input price-input"
                        placeholder="0"
                        value={amount > 0 ? formatCLPNumber(amount) : ''}
                        onChange={(e) => handleUpdatePayerAmount(pid, e.target.value)}
                        aria-label={`Cuánto pagó ${label}`}
                      />
                    </div>
                  </div>
                )
              })}

              <div
                className={`payer-status-bar tabular ${isPaidBalanced ? 'is-ok' : 'is-warn'}`}
                role="status"
              >
                <span>
                  {isPaidBalanced
                    ? `✓ Total pagado cuadra (${formatCLP(calc.grandTotal)})`
                    : paidDifference > 0
                      ? `Faltan ${formatCLP(paidDifference)} por asignar`
                      : `Sobran ${formatCLP(Math.abs(paidDifference))} respecto al total`}
                </span>
                {!isPaidBalanced && (
                  <button
                    type="button"
                    className="payer-fill-btn"
                    onClick={() =>
                      handleFillRemainingFor(effectivePayerIds[effectivePayerIds.length - 1])
                    }
                  >
                    Completar en{' '}
                    {effectivePayerIds[effectivePayerIds.length - 1] === EXTERNAL_PAYER_ID
                      ? 'Yo'
                      : (personById.get(effectivePayerIds[effectivePayerIds.length - 1])?.name ??
                        'último')}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Settlement Transfers Summary (prominent when multiple people paid) */}
        {isMultiPayer && isPaidBalanced && settlement.transfers.length > 0 && (
          <section className="card" aria-labelledby="section-transfers">
            <div className="section-header">
              <div className="section-step">
                <CreditCard size={17} style={{ color: 'var(--accent-ink)' }} />
                <h2 id="section-transfers" className="section-title">
                  Cómo se salda la cuenta
                </h2>
              </div>
              <span className="section-meta">
                {settlement.transfers.length}{' '}
                {settlement.transfers.length === 1 ? 'transferencia' : 'transferencias'}
              </span>
            </div>

            <div className="transfer-list">
              {settlement.transfers.map((tr) => (
                <div key={`${tr.fromId}-${tr.toId}`} className="transfer-row">
                  <div className="transfer-party">
                    <span className={`person-avatar avatar-c${tr.fromColorIndex}`}>
                      {getInitials(tr.fromName)}
                    </span>
                    <span>{tr.fromName}</span>
                    <ArrowRight size={15} className="transfer-arrow" />
                    <span>{tr.toName}</span>
                  </div>
                  <span className="transfer-amount tabular">{formatCLP(tr.amount)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {validationError && (
          <div className="inline-alert is-warning" role="alert">
            <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{validationError}</span>
          </div>
        )}

        <p className="payer-hint" style={{ paddingLeft: 2 }}>
          {myDebtsToCreateCount > 0 && debtorsToCreateCount === 0 ? (
            <>
              Al tocar <strong>Listo</strong> se{' '}
              {myDebtsToCreateCount === 1
                ? 'guardará tu deuda'
                : `guardarán tus ${myDebtsToCreateCount} deudas`}{' '}
              en tu menú <strong>Mis deudas</strong>.
            </>
          ) : (
            <>
              Al tocar <strong>Listo</strong> se guardarán {debtorsToCreateCount}{' '}
              {debtorsToCreateCount === 1 ? 'deudor' : 'deudores'} en tu menú{' '}
              <strong>Deudores</strong>
              {myDebtsToCreateCount > 0 ? (
                <>
                  {' '}y {myDebtsToCreateCount}{' '}
                  {myDebtsToCreateCount === 1 ? 'deuda' : 'deudas'} en <strong>Mis deudas</strong>
                </>
              ) : null}
              .
            </>
          )}
        </p>

        {/* Exact two buttons requested: "Hacer cambios" and "Listo" */}
        <div className="action-pair">
          <button
            id="make-changes-btn"
            type="button"
            className="btn btn-secondary"
            onClick={handleMakeChanges}
          >
            <ArrowLeft size={16} />
            Hacer cambios
          </button>
          <button
            id="confirm-ready-btn"
            type="button"
            className="btn btn-primary"
            onClick={handleConfirmReady}
          >
            <Check size={17} />
            {editingHistoryId ? 'Guardar cambios' : 'Listo'}
          </button>
        </div>
      </>
    )
  }

  // ========================================================================
  // STEP 4: DONE (Saved to Deudores / Mis deudas + WhatsApp Share)
  // ========================================================================
  const savedDebtorsCount = finalizedSplit ? selectDebtorTransfers(finalizedSplit).length : 0
  const savedMyDebtsCount = finalizedSplit ? selectMyDebtTransfers(finalizedSplit).length : 0

  return (
    <>
      <div className="done-banner" role="status">
        <span className="done-banner-icon">
          <CheckCircle2 size={20} />
        </span>
        <div>
          <h1 className="done-banner-title">¡Cuenta lista y guardada!</h1>
          <p className="done-banner-sub">
            {savedDebtorsCount > 0 && savedMyDebtsCount > 0
              ? `Registramos ${savedDebtorsCount} en Deudores y ${savedMyDebtsCount} en Mis deudas.`
              : savedMyDebtsCount > 0
                ? `Registramos ${savedMyDebtsCount} ${
                    savedMyDebtsCount === 1 ? 'deuda' : 'deudas'
                  } en tu menú de Mis deudas.`
                : savedDebtorsCount > 0
                  ? `Registramos a ${savedDebtorsCount} ${
                      savedDebtorsCount === 1 ? 'persona' : 'personas'
                    } en tu menú de Deudores.`
                  : 'La cuenta quedó saldada y registrada en tu historial local.'}
          </p>
        </div>
      </div>

      <section className="card">
        <div className="section-header">
          <h2 className="section-title">Mensaje listo para WhatsApp</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyWhatsApp}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>

        <div className="whatsapp-preview" aria-label="Vista previa del mensaje de WhatsApp">
          {whatsappMessage}
        </div>

        <button
          id="share-whatsapp-btn"
          type="button"
          className="btn btn-whatsapp btn-block"
          onClick={() => openWhatsAppShare(whatsappMessage)}
        >
          <Share2 size={17} />
          Enviar por WhatsApp
        </button>

        <div className="action-pair">
          <button
            id="share-receipt-btn"
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowShareModal(true)}
          >
            <ReceiptText size={16} />
            Imagen boleta
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleCopyWhatsApp}>
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? '¡Copiado!' : 'Copiar texto'}
          </button>
        </div>
      </section>

      {showShareModal && finalizedSplit && (
        <ShareReceiptModal
          title={finalizedSplit.eventName}
          payload={{ kind: 'split', split: finalizedSplit }}
          whatsappText={whatsappMessage}
          onClose={() => setShowShareModal(false)}
        />
      )}

      <div className="action-pair">
        {savedMyDebtsCount > 0 && savedDebtorsCount === 0 ? (
          <button type="button" className="btn btn-secondary" onClick={onGoToMyDebts}>
            Ver Mis deudas
          </button>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={onGoToDebtors}>
            Ver Deudores
          </button>
        )}
        <button
          id="new-split-btn"
          type="button"
          className="btn btn-primary"
          onClick={handleStartNewSplit}
        >
          Nueva cuenta
        </button>
      </div>
    </>
  )
}
