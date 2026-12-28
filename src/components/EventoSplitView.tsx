import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Share2,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { useNavigation } from '../contexts/NavigationContext'
import { createId, normalizeName, selectDebtorTransfers, selectMyDebtTransfers } from '../services/storage'
import type { EventExpense, Person, SavedSplit } from '../types/models'
import {
  calculateEventBalance,
  formatCLP,
  formatCLPNumber,
  parseCLP,
} from '../utils/currency'
import { buildWhatsAppSummary, copyToClipboard, openWhatsAppShare } from '../utils/whatsapp'
import { ShareReceiptModal } from './ShareReceiptModal'

type EventStep = 'setup' | 'balance' | 'done'

interface EventoSplitViewProps {
  initialSplit?: SavedSplit | null
  onClearInitialSplit?: () => void
  isEditingHistory?: boolean
  onCancelHistoryEdit?: () => void
  onHistoryEditSaved?: (splitId: string, extraSteps?: number) => void
  suggestedPeople?: string[]
  historyCount: number
  onOpenHistory: () => void
  onSplitConfirmed: (split: SavedSplit) => void
  onGoToDebtors: () => void
  onGoToMyDebts: () => void
  onStepChange: (isSetup: boolean) => void
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

export function EventoSplitView({
  initialSplit,
  onClearInitialSplit,
  isEditingHistory = false,
  onCancelHistoryEdit,
  onHistoryEditSaved,
  suggestedPeople = [],
  historyCount,
  onOpenHistory,
  onSplitConfirmed,
  onGoToDebtors,
  onGoToMyDebts,
  onStepChange,
}: EventoSplitViewProps) {
  const nav = useNavigation()
  const flowDepthRef = useRef(0)
  const [step, setStep] = useState<EventStep>('setup')
  const [splitId, setSplitId] = useState<string>(() => initialSplit?.id ?? createId('event'))
  const [originalDateISO, setOriginalDateISO] = useState<string | null>(
    () => initialSplit?.dateISO ?? null
  )
  const [eventName, setEventName] = useState(() => initialSplit?.eventName ?? '')
  const [people, setPeople] = useState<Person[]>(() => initialSplit?.people ?? [])
  const [personInput, setPersonInput] = useState('')
  const [expenses, setExpenses] = useState<EventExpense[]>(
    () => initialSplit?.eventExpenses ?? []
  )

  // Expense draft editor
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null)
  const [draftDesc, setDraftDesc] = useState('')
  const [draftAmount, setDraftAmount] = useState(0)
  const [draftPaidBy, setDraftPaidBy] = useState<string>('')
  const [draftSplitAmong, setDraftSplitAmong] = useState<string[] | null>(null) // null = Todos

  const [validationError, setValidationError] = useState<string | null>(null)
  const [finalizedSplit, setFinalizedSplit] = useState<SavedSplit | null>(null)
  const [showShareModal, setShowShareModal] = useState(false)

  useEffect(() => {
    if (!initialSplit || initialSplit.kind !== 'evento') return
    setSplitId(initialSplit.id)
    setOriginalDateISO(initialSplit.dateISO ?? null)
    setEventName(initialSplit.eventName)
    setPeople(initialSplit.people.map((p) => ({ ...p })))
    setExpenses(
      (initialSplit.eventExpenses ?? []).map((ex) => ({
        ...ex,
        splitAmongIds: [...ex.splitAmongIds],
      }))
    )
    setStep('setup')
    setValidationError(null)
    setFinalizedSplit(null)
    setEditingExpenseId(null)
    onClearInitialSplit?.()
  }, [initialSplit, onClearInitialSplit])
  const [copied, setCopied] = useState(false)

  const personInputRef = useRef<HTMLInputElement | null>(null)
  const [personInputFocused, setPersonInputFocused] = useState(false)
  const personBlurTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (personBlurTimerRef.current !== null) window.clearTimeout(personBlurTimerRef.current)
    }
  }, [])

  useEffect(() => {
    onStepChange(step === 'setup')
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [step, onStepChange])

  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people])

  const hasYo = useMemo(
    () => people.some((p) => p.name.trim().toLowerCase() === 'yo'),
    [people]
  )

  const effectiveDraftPaidBy = useMemo(() => {
    if (draftPaidBy && personById.has(draftPaidBy)) return draftPaidBy
    return people[0]?.id ?? ''
  }, [draftPaidBy, personById, people])

  const effectiveDraftSplitAmong = useMemo(() => {
    const allIds = people.map((p) => p.id)
    if (draftSplitAmong === null) return allIds
    return draftSplitAmong.filter((id) => personById.has(id))
  }, [draftSplitAmong, people, personById])

  const isDraftAllSelected =
    people.length > 0 && effectiveDraftSplitAmong.length === people.length

  const balance = useMemo(
    () => calculateEventBalance({ people, expenses }),
    [people, expenses]
  )

  const whatsappMessage = useMemo(
    () => (finalizedSplit ? buildWhatsAppSummary(finalizedSplit) : ''),
    [finalizedSplit]
  )

  // ---- People management ----
  function addPerson(customName?: string) {
    const raw = (customName ?? personInput).trim()
    if (!raw) return
    if (people.some((p) => p.name.toLowerCase() === raw.toLowerCase())) {
      setValidationError(`"${raw}" ya está en la lista.`)
      return
    }
    const nextPerson: Person = {
      id: createId('p'),
      name: raw,
      colorIndex: people.length % 8,
    }
    setPeople((prev) => [...prev, nextPerson])
    // Keep existing expenses that were shared by everyone synced? Better: keep explicit IDs as chosen,
    // while new expense draft with null ("Todos") automatically includes the newly added person.
    if (!draftPaidBy) {
      setDraftPaidBy(nextPerson.id)
    }
    if (!customName) {
      setPersonInput('')
      personInputRef.current?.focus()
    }
    setValidationError(null)
  }

  function removePerson(personId: string) {
    setPeople((prev) => prev.filter((p) => p.id !== personId))
    setExpenses((prev) =>
      prev
        .filter((exp) => exp.paidByPersonId !== personId)
        .map((exp) => ({
          ...exp,
          splitAmongIds: exp.splitAmongIds.filter((id) => id !== personId),
        }))
        .filter((exp) => exp.splitAmongIds.length > 0)
    )
    if (draftPaidBy === personId) setDraftPaidBy('')
    if (draftSplitAmong !== null) {
      setDraftSplitAmong(draftSplitAmong.filter((id) => id !== personId))
    }
  }

  // ---- Expense draft management ----
  function resetDraft() {
    setEditingExpenseId(null)
    setDraftDesc('')
    setDraftAmount(0)
    setDraftSplitAmong(null)
  }

  function toggleDraftSharer(personId: string) {
    const current = effectiveDraftSplitAmong
    const exists = current.includes(personId)
    const next = exists ? current.filter((id) => id !== personId) : [...current, personId]
    setDraftSplitAmong(next.length === people.length ? null : next)
    setValidationError(null)
  }

  function toggleDraftAllSharers() {
    if (isDraftAllSelected) {
      setDraftSplitAmong([])
    } else {
      setDraftSplitAmong(null)
    }
    setValidationError(null)
  }

  function handleSaveExpense(e: React.FormEvent) {
    e.preventDefault()
    const cleanDesc = draftDesc.trim()
    if (!cleanDesc) {
      setValidationError('Escribe qué se compró (ej: Carne y carbón, Copete…).')
      return
    }
    if (draftAmount <= 0) {
      setValidationError('Ingresa un monto mayor a $0 para esta compra.')
      return
    }
    if (!effectiveDraftPaidBy) {
      setValidationError('Selecciona quién pagó esta compra.')
      return
    }
    if (effectiveDraftSplitAmong.length === 0) {
      setValidationError('Selecciona al menos una persona entre quienes se reparte esta compra.')
      return
    }

    if (editingExpenseId) {
      setExpenses((prev) =>
        prev.map((exp) => {
          if (exp.id !== editingExpenseId) return exp
          const sameSplit =
            exp.amount === draftAmount &&
            exp.paidByPersonId === effectiveDraftPaidBy &&
            exp.splitAmongIds.length === effectiveDraftSplitAmong.length &&
            exp.splitAmongIds.every((id) => effectiveDraftSplitAmong.includes(id))
          return {
            ...exp,
            description: cleanDesc,
            amount: draftAmount,
            paidByPersonId: effectiveDraftPaidBy,
            splitAmongIds: [...effectiveDraftSplitAmong],
            customShares: sameSplit ? exp.customShares : undefined,
            customPayers: sameSplit ? exp.customPayers : undefined,
          }
        })
      )
    } else {
      const nextExpense: EventExpense = {
        id: createId('exp'),
        description: cleanDesc,
        amount: draftAmount,
        paidByPersonId: effectiveDraftPaidBy,
        splitAmongIds: [...effectiveDraftSplitAmong],
      }
      setExpenses((prev) => [...prev, nextExpense])
    }

    resetDraft()
    setValidationError(null)
  }

  function handleEditExpense(exp: EventExpense) {
    setEditingExpenseId(exp.id)
    setDraftDesc(exp.description)
    setDraftAmount(exp.amount)
    setDraftPaidBy(exp.paidByPersonId)
    setDraftSplitAmong(exp.splitAmongIds.length === people.length ? null : [...exp.splitAmongIds])
    setValidationError(null)
  }

  function handleDeleteExpense(expId: string) {
    setExpenses((prev) => prev.filter((e) => e.id !== expId))
    if (editingExpenseId === expId) resetDraft()
  }

  function handleLoadSampleEvent() {
    const pYo: Person = { id: createId('p'), name: 'Yo', colorIndex: 0 }
    const pCami: Person = { id: createId('p'), name: 'Camila', colorIndex: 1 }
    const pDiego: Person = { id: createId('p'), name: 'Diego', colorIndex: 2 }
    const pSofi: Person = { id: createId('p'), name: 'Sofía', colorIndex: 3 }

    const samplePeople = [pYo, pCami, pDiego, pSofi]
    const allIds = samplePeople.map((p) => p.id)

    setEventName('Asado sábado')
    setPeople(samplePeople)
    setDraftPaidBy(pYo.id)
    setDraftSplitAmong(null)
    setExpenses([
      {
        id: createId('exp'),
        description: 'Carne y carbón',
        amount: 34000,
        paidByPersonId: pYo.id,
        splitAmongIds: allIds,
      },
      {
        id: createId('exp'),
        description: 'Copete (piscola y cervezas)',
        amount: 18000,
        paidByPersonId: pCami.id,
        // Sofía no toma alcohol -> repartido entre 3
        splitAmongIds: [pYo.id, pCami.id, pDiego.id],
      },
      {
        id: createId('exp'),
        description: 'Bebidas, hielo y ensaladas',
        amount: 12000,
        paidByPersonId: pDiego.id,
        splitAmongIds: allIds,
      },
      {
        id: createId('exp'),
        description: 'Pan y pebre',
        amount: 4500,
        paidByPersonId: pSofi.id,
        splitAmongIds: allIds,
      },
    ])
    resetDraft()
    setValidationError(null)
  }

  // ---- Navigation ----
  function validateEventSetup(): boolean {
    if (!eventName.trim()) {
      setValidationError('Ingresa un nombre para el evento (ej: Asado sábado).')
      return false
    }
    if (people.length < 2) {
      setValidationError('Agrega al menos 2 participantes para calcular el balance.')
      return false
    }
    if (expenses.length === 0) {
      setValidationError('Agrega al menos una compra del evento para continuar.')
      return false
    }
    setValidationError(null)
    return true
  }

  function handleCalculateBalance() {
    if (!validateEventSetup()) return
    flowDepthRef.current += 1
    setStep('balance')
    nav.pushRoute({
      route: '#split/evento/balance',
      label: 'Balance',
      onLeaveBack: () => {
        flowDepthRef.current = Math.max(0, flowDepthRef.current - 1)
        setValidationError(null)
        setStep('setup')
      },
      onEnterForward: () => {
        flowDepthRef.current += 1
        setStep('balance')
      },
    })
  }

  function buildFinalizedEvento(): SavedSplit {
    return {
      id: splitId,
      kind: 'evento',
      eventName: eventName.trim(),
      dateISO: originalDateISO ?? new Date().toISOString(),
      mode: 'by_item',
      people,
      items: [],
      eventExpenses: expenses,
      subtotal: balance.grandTotal,
      tipPercent: 0,
      tipAmount: 0,
      grandTotal: balance.grandTotal,
      payerPersonId: null,
      payers: balance.payers,
      transfers: balance.transfers,
      shares: balance.shares,
      createdAt: Date.now(),
    }
  }

  function handleConfirmReady() {
    const finalized = buildFinalizedEvento()
    onSplitConfirmed(finalized)

    if (isEditingHistory && onHistoryEditSaved) {
      const extra = flowDepthRef.current
      flowDepthRef.current = 0
      resetEventFieldsOnly()
      onHistoryEditSaved(finalized.id, extra)
      return
    }

    setFinalizedSplit(finalized)
    setCopied(false)
    flowDepthRef.current += 1
    setStep('done')
    nav.pushRoute({
      route: '#split/evento/listo',
      label: 'Listo',
      onLeaveBack: () => {
        flowDepthRef.current = Math.max(0, flowDepthRef.current - 1)
        setStep('balance')
      },
      onEnterForward: () => {
        flowDepthRef.current += 1
        setStep('done')
      },
    })
  }

  function handleDirectSaveHistoryEdit() {
    if (!validateEventSetup()) return
    const finalized = buildFinalizedEvento()
    onSplitConfirmed(finalized)
    const extra = flowDepthRef.current
    flowDepthRef.current = 0
    resetEventFieldsOnly()
    onHistoryEditSaved?.(finalized.id, extra)
  }

  function handleCancelEdit() {
    flowDepthRef.current = 0
    resetEventFieldsOnly()
    onCancelHistoryEdit?.()
  }

  function resetEventFieldsOnly() {
    setSplitId(createId('event'))
    setOriginalDateISO(null)
    setEventName('')
    setPeople([])
    setPersonInput('')
    setExpenses([])
    resetDraft()
    setDraftPaidBy('')
    setValidationError(null)
    setFinalizedSplit(null)
    setCopied(false)
    setStep('setup')
  }

  function handleResetEvent() {
    const depthToPop = flowDepthRef.current
    flowDepthRef.current = 0
    resetEventFieldsOnly()
    if (depthToPop > 0) {
      nav.popSilently(depthToPop)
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

  // ========================================================================
  // STEP 1: EVENT SETUP (Nombre + Participantes + Compras)
  // ========================================================================
  if (step === 'setup') {
    return (
      <>
        {isEditingHistory && (
          <div className="step-nav-bar">
            <button
              id="evento-cancel-edit-top-btn"
              type="button"
              className="back-link"
              onClick={handleCancelEdit}
            >
              <ArrowLeft size={17} />
              Cancelar
            </button>
            <span className="pill-status">Editando evento</span>
          </div>
        )}

        {/* 1. Nombre del evento */}
        <section className="card" aria-labelledby="ev-section-name">
          <div className="section-header">
            <div className="section-step">
              <span className="step-dot">1</span>
              <h2 id="ev-section-name" className="section-title">
                Nombre del evento
              </h2>
            </div>
            {!isEditingHistory && (eventName || people.length > 0 || expenses.length > 0) && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleResetEvent}
                aria-label="Limpiar evento"
              >
                <RotateCcw size={14} />
                Limpiar
              </button>
            )}
          </div>

          <input
            id="evento-name-input"
            type="text"
            className="field-input"
            placeholder="Ej: Asado sábado, Cumple Mati, Playa…"
            value={eventName}
            onChange={(e) => {
              setEventName(e.target.value)
              if (validationError) setValidationError(null)
            }}
            autoComplete="off"
          />

          {people.length === 0 && expenses.length === 0 && (
            <div>
              <button
                id="load-sample-event-btn"
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleLoadSampleEvent}
              >
                <Sparkles size={14} />
                Probar con asado de ejemplo
              </button>
            </div>
          )}
        </section>

        {/* 2. Participantes */}
        <section className="card" aria-labelledby="ev-section-people">
          <div className="section-header">
            <div className="section-step">
              <span className="step-dot">2</span>
              <h2 id="ev-section-people" className="section-title">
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
                <span className="section-meta tabular">{people.length} pers.</span>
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
              id="evento-person-input"
              type="text"
              className="field-input"
              placeholder="Nombre (ej: Camila, Diego, Sofía…)"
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
              id="evento-add-person-btn"
              type="submit"
              className="btn btn-primary btn-icon"
              aria-label="Agregar participante"
              disabled={!personInput.trim()}
            >
              <Plus size={18} />
            </button>
          </form>

          {personInputFocused &&
            (() => {
              const addedKeys = new Set(people.map((p) => normalizeName(p.name)))
              const q = normalizeName(personInput)
              const filtered = suggestedPeople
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
            <div className="chips-wrap" role="list" aria-label="Participantes del evento">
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

        {/* 3. Compras y gastos del evento */}
        <section className="card" aria-labelledby="ev-section-expenses">
          <div className="section-header">
            <div className="section-step">
              <span className="step-dot">3</span>
              <h2 id="ev-section-expenses" className="section-title">
                Compras y gastos
              </h2>
            </div>
            {expenses.length > 0 && (
              <span className="section-meta tabular">
                {expenses.length} {expenses.length === 1 ? 'compra' : 'compras'}
              </span>
            )}
          </div>

          {people.length < 2 ? (
            <p className="payer-hint">
              Agrega al menos 2 participantes arriba para empezar a registrar compras y quién pagó
              cada una.
            </p>
          ) : (
            <form className="expense-editor" onSubmit={handleSaveExpense}>
              <div className="expense-editor-grid">
                <input
                  id="expense-desc-input"
                  type="text"
                  className="item-input"
                  placeholder="Ej: Carne, Copete, Hielo…"
                  value={draftDesc}
                  onChange={(e) => setDraftDesc(e.target.value)}
                  autoComplete="off"
                />
                <div className="price-input-wrap">
                  <span className="price-prefix">$</span>
                  <input
                    id="expense-amount-input"
                    type="text"
                    inputMode="numeric"
                    className="item-input price-input"
                    placeholder="0"
                    value={draftAmount > 0 ? formatCLPNumber(draftAmount) : ''}
                    onChange={(e) => setDraftAmount(parseCLP(e.target.value))}
                    aria-label="Monto de la compra en pesos"
                  />
                </div>
              </div>

              <div>
                <span className="expense-sub-label">¿Quién lo pagó?</span>
                <div className="selector-grid">
                  {people.map((person) => {
                    const selected = effectiveDraftPaidBy === person.id
                    return (
                      <button
                        key={person.id}
                        type="button"
                        className={`person-toggle ${selected ? 'is-selected' : ''}`}
                        onClick={() => setDraftPaidBy(person.id)}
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
              </div>

              <div>
                <span className="expense-sub-label">
                  ¿Entre quiénes se reparte?{' '}
                  <span style={{ fontWeight: 500, color: 'var(--ink-tertiary)' }}>
                    (toca para excluir a alguien)
                  </span>
                </span>
                <div className="selector-grid">
                  <button
                    type="button"
                    className={`person-toggle person-toggle-all ${
                      isDraftAllSelected ? 'is-selected' : ''
                    }`}
                    onClick={toggleDraftAllSharers}
                    aria-pressed={isDraftAllSelected}
                  >
                    <Users size={14} />
                    Todos
                  </button>
                  {people.map((person) => {
                    const selected = effectiveDraftSplitAmong.includes(person.id)
                    return (
                      <button
                        key={person.id}
                        type="button"
                        className={`person-toggle ${selected ? 'is-selected' : ''}`}
                        onClick={() => toggleDraftSharer(person.id)}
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
              </div>

              <div className="input-row">
                <button
                  id="save-expense-btn"
                  type="submit"
                  className="btn btn-primary btn-sm"
                  style={{ flex: 1 }}
                >
                  {editingExpenseId ? <Check size={15} /> : <Plus size={15} />}
                  {editingExpenseId ? 'Guardar cambios' : 'Agregar compra'}
                </button>
                {editingExpenseId && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={resetDraft}
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          )}

          {expenses.length > 0 && (
            <>
              <div className="expense-list" aria-label="Compras registradas">
                {expenses.map((exp) => {
                  const isFromBoleta = Boolean(exp.customShares && Object.keys(exp.customShares).length > 0)
                  const payer = personById.get(exp.paidByPersonId)
                  const customPayerNames = exp.customPayers
                    ? Object.entries(exp.customPayers)
                        .filter(([, amt]) => amt > 0)
                        .map(([pid]) => personById.get(pid) ?? 'Alguien')
                    : []
                  const payerLabel =
                    customPayerNames.length > 1
                      ? `Pagaron ${customPayerNames.join(', ')}`
                      : `Pagó ${payer?.name ?? 'Alguien'}`
                  const allIncluded = exp.splitAmongIds.length === people.length
                  const excludedNames = allIncluded
                    ? []
                    : people
                        .filter((p) => !exp.splitAmongIds.includes(p.id))
                        .map((p) => p.name)
                  const splitLabel = isFromBoleta
                    ? `Boleta · ${exp.splitAmongIds.length} pers.`
                    : allIncluded
                      ? `Todos (${people.length})`
                      : excludedNames.length === 1
                        ? `Todos menos ${excludedNames[0]}`
                        : `${exp.splitAmongIds.length} personas`

                  return (
                    <div key={exp.id} className="expense-card">
                      <div className="expense-card-info">
                        <span className="expense-card-title">{exp.description}</span>
                        <span className="expense-card-meta">
                          <strong>{payerLabel}</strong> · {splitLabel}
                        </span>
                      </div>
                      <div className="expense-card-right">
                        <span className="expense-card-amount tabular">{formatCLP(exp.amount)}</span>
                        <button
                          type="button"
                          className="icon-action-btn"
                          onClick={() => handleEditExpense(exp)}
                          aria-label={`Editar ${exp.description}`}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-action-btn is-danger"
                          onClick={() => handleDeleteExpense(exp.id)}
                          aria-label={`Eliminar ${exp.description}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="totals-summary">
                <div className="totals-line totals-grand">
                  <span>Total del evento</span>
                  <span className="tabular">{formatCLP(balance.grandTotal)}</span>
                </div>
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

        {isEditingHistory ? (
          <>
            <div className="action-pair">
              <button
                id="evento-cancel-edit-btn"
                type="button"
                className="btn btn-secondary"
                onClick={handleCancelEdit}
              >
                <ArrowLeft size={16} />
                Cancelar
              </button>
              <button
                id="evento-save-edit-btn"
                type="button"
                className="btn btn-primary"
                onClick={handleDirectSaveHistoryEdit}
              >
                <Check size={17} />
                Guardar cambios
              </button>
            </div>
            <button
              id="calculate-event-balance-btn"
              type="button"
              className="btn btn-ghost btn-sm btn-block"
              onClick={handleCalculateBalance}
            >
              Ver balance antes de guardar
              <ArrowRight size={15} />
            </button>
          </>
        ) : (
          <>
            <button
              id="calculate-event-balance-btn"
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleCalculateBalance}
            >
              Calcular balance
              <ArrowRight size={18} />
            </button>

            <button
              id="evento-open-history-btn"
              type="button"
              className="history-entry-btn"
              onClick={onOpenHistory}
            >
              <History size={15} />
              <span>Historial de cuentas</span>
              {historyCount > 0 && <span className="tab-count-pill tabular">{historyCount}</span>}
            </button>
          </>
        )}
      </>
    )
  }

  // ========================================================================
  // STEP 2: EVENT BALANCE PREVIEW ("Hacer cambios" & "Listo")
  // ========================================================================
  if (step === 'balance') {
    const previewSplit: SavedSplit = {
      id: splitId,
      kind: 'evento',
      eventName: eventName.trim(),
      dateISO: new Date().toISOString(),
      mode: 'by_item',
      people,
      items: [],
      eventExpenses: expenses,
      subtotal: balance.grandTotal,
      tipPercent: 0,
      tipAmount: 0,
      grandTotal: balance.grandTotal,
      payerPersonId: null,
      payers: balance.payers,
      transfers: balance.transfers,
      shares: balance.shares,
      createdAt: Date.now(),
    }
    const debtorsToCreateCount = selectDebtorTransfers(previewSplit).length
    const myDebtsToCreateCount = selectMyDebtTransfers(previewSplit).length

    return (
      <>
        <div className="page-intro">
          <div>
            <h1 className="page-title">Balance del evento</h1>
            <p className="page-subtitle">Cuánto puso cada uno, cuánto le toca y cómo se salda.</p>
          </div>
        </div>

        <section className="hero-summary">
          <span className="hero-event-tag">{eventName}</span>
          <div className="hero-total-row">
            <span className="hero-total-amount tabular">{formatCLP(balance.grandTotal)}</span>
            <span className="hero-mode-label tabular">
              {expenses.length} {expenses.length === 1 ? 'compra' : 'compras'} · {people.length}{' '}
              pers.
            </span>
          </div>
        </section>

        {/* Per-person balance cards */}
        {balance.shares.map((share) => {
          const isCreditor = share.netBalance > 0
          const isDebtor = share.netBalance < 0
          const isSettled = share.netBalance === 0

          return (
            <article key={share.personId} className="person-share-card">
              <div className="person-share-head">
                <div className="person-share-identity">
                  <span className={`person-avatar person-avatar-lg avatar-c${share.colorIndex}`}>
                    {getInitials(share.personName)}
                  </span>
                  <div>
                    <div className="person-share-name">{share.personName}</div>
                    {share.paidAmount > 0 ? (
                      <span className="payer-badge tabular">
                        Gastó {formatCLP(share.paidAmount)}
                      </span>
                    ) : (
                      <span className="assign-item-sub">Sin compras registradas</span>
                    )}
                  </div>
                </div>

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
              </div>

              <div className="share-items-list">
                {share.items.map((it) => (
                  <div key={it.itemId} className="share-item-line">
                    <span className="share-item-left">
                      <span>{it.name}</span>
                      {it.sharedWithCount > 1 && (
                        <span className="share-fraction">1/{it.sharedWithCount}</span>
                      )}
                    </span>
                    <span className="tabular">{formatCLP(it.shareAmount)}</span>
                  </div>
                ))}
                <div className="share-item-line share-paid-line">
                  <span>Le corresponde del evento</span>
                  <span className="tabular">{formatCLP(share.total)}</span>
                </div>
              </div>
            </article>
          )
        })}

        {/* Minimal settlement transfers */}
        <section className="card" aria-labelledby="ev-section-transfers">
          <div className="section-header">
            <div className="section-step">
              <CreditCard size={17} style={{ color: 'var(--accent-ink)' }} />
              <h2 id="ev-section-transfers" className="section-title">
                Cómo se salda el evento
              </h2>
            </div>
            <span className="section-meta tabular">
              {balance.transfers.length}{' '}
              {balance.transfers.length === 1 ? 'transferencia' : 'transferencias'}
            </span>
          </div>

          {balance.transfers.length === 0 ? (
            <p className="payer-hint">
              ¡Todos gastaron exactamente lo que les correspondía! No se necesitan transferencias.
            </p>
          ) : (
            <div className="transfer-list">
              {balance.transfers.map((tr) => (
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
          )}
        </section>

        <p className="payer-hint" style={{ paddingLeft: 2 }}>
          {myDebtsToCreateCount > 0 && debtorsToCreateCount === 0 ? (
            <>
              Al tocar <strong>Listo</strong> se {myDebtsToCreateCount === 1 ? 'guardará tu deuda' : `guardarán tus ${myDebtsToCreateCount} deudas`} en tu menú{' '}
              <strong>Mis deudas</strong>.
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

        <div className="action-pair">
          <button
            id="evento-make-changes-btn"
            type="button"
            className="btn btn-secondary"
            onClick={() => nav.goBack(() => setStep('setup'))}
          >
            <ArrowLeft size={16} />
            Hacer cambios
          </button>
          <button
            id="evento-confirm-ready-btn"
            type="button"
            className="btn btn-primary"
            onClick={handleConfirmReady}
          >
            <Check size={17} />
            {isEditingHistory ? 'Guardar cambios' : 'Listo'}
          </button>
        </div>
      </>
    )
  }

  // ========================================================================
  // STEP 3: DONE (Saved to Deudores / Mis deudas + WhatsApp Share)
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
          <h1 className="done-banner-title">¡Balance del evento guardado!</h1>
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
                  : 'El evento quedó saldado y guardado en tu historial local.'}
          </p>
        </div>
      </div>

      <section className="card">
        <div className="section-header">
          <h2 className="section-title">Resumen listo para WhatsApp</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyWhatsApp}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>

        <div className="whatsapp-preview" aria-label="Vista previa del mensaje de WhatsApp">
          {whatsappMessage}
        </div>

        <button
          id="evento-share-whatsapp-btn"
          type="button"
          className="btn btn-whatsapp btn-block"
          onClick={() => openWhatsAppShare(whatsappMessage)}
        >
          <Share2 size={17} />
          Enviar por WhatsApp
        </button>

        <div className="action-pair">
          <button
            id="evento-share-receipt-btn"
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowShareModal(true)}
          >
            <Share2 size={16} />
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
          id="new-evento-btn"
          type="button"
          className="btn btn-primary"
          onClick={handleResetEvent}
        >
          Nuevo evento
        </button>
      </div>
    </>
  )
}
