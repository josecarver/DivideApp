import { createId, normalizeName } from '../services/storage'
import {
  EXTERNAL_PAYER_ID,
  type DebtorEntry,
  type EventExpense,
  type MyDebtEntry,
  type Person,
  type SavedSplit,
} from '../types/models'
import { calculateEventBalance } from './currency'

/**
 * Returns true if an Event split still has at least one unpaid debt in Deudores or Mis deudas.
 * Events where everyone has already paid (all linked debts are 'paid' or none remain pending)
 * are considered closed and excluded from active targets.
 */
export function isEventActive(
  split: SavedSplit,
  debtors: DebtorEntry[],
  myDebts: MyDebtEntry[]
): boolean {
  if (split.kind !== 'evento') return false
  const hasPendingDebtor = debtors.some(
    (d) => d.splitId === split.id && d.status !== 'paid' && d.amount - d.paidAmount > 0
  )
  const hasPendingMyDebt = myDebts.some(
    (d) => d.splitId === split.id && d.status !== 'paid' && d.amount - d.paidAmount > 0
  )
  return hasPendingDebtor || hasPendingMyDebt
}

/**
 * Integrates a Boleta SavedSplit into either an existing active Event or a brand-new Event,
 * preserving each person's exact Boleta consumption (items, discount, tip) and payer contributions.
 */
export function mergeBoletaIntoEvent(params: {
  boleta: SavedSplit
  targetEvent?: SavedSplit | null
  newEventName?: string
}): SavedSplit {
  const { boleta, targetEvent, newEventName } = params

  const mergedPeople: Person[] = targetEvent
    ? targetEvent.people.map((p) => ({ ...p }))
    : []

  const idByNorm = new Map<string, string>()
  for (const p of mergedPeople) {
    idByNorm.set(normalizeName(p.name), p.id)
  }

  function ensurePerson(name: string, preferredColor?: number): string {
    const clean = name.trim() || 'Persona'
    const norm = normalizeName(clean)
    const existingId = idByNorm.get(norm)
    if (existingId) return existingId
    const nextPerson: Person = {
      id: createId('p'),
      name: clean,
      colorIndex: typeof preferredColor === 'number' ? preferredColor : mergedPeople.length % 8,
    }
    mergedPeople.push(nextPerson)
    idByNorm.set(norm, nextPerson.id)
    return nextPerson.id
  }

  // Map every participant from the Boleta into the Event's participant list
  const boletaToEventId = new Map<string, string>()
  for (const p of boleta.people) {
    const mappedId = ensurePerson(p.name, p.colorIndex)
    boletaToEventId.set(p.id, mappedId)
  }

  // Map payers (creating "Yo" if the Boleta had external "Yo" as payer)
  const customPayers: Record<string, number> = {}
  const activePayers = boleta.payers.filter((p) => p.amount > 0)
  for (const payer of activePayers) {
    let mappedPayerId: string
    if (payer.personId === EXTERNAL_PAYER_ID) {
      mappedPayerId = ensurePerson('Yo', 0)
    } else {
      mappedPayerId =
        boletaToEventId.get(payer.personId) ?? ensurePerson(payer.personName || 'Yo', 0)
    }
    customPayers[mappedPayerId] = (customPayers[mappedPayerId] ?? 0) + Math.round(payer.amount)
  }

  const payerEntries = Object.entries(customPayers).filter(([, amt]) => amt > 0)
  const primaryPayerId =
    payerEntries.length > 0
      ? payerEntries.sort((a, b) => b[1] - a[1])[0][0]
      : mergedPeople[0]?.id ?? ensurePerson('Yo', 0)

  // Map exact per-person consumption shares from the Boleta
  const customShares: Record<string, number> = {}
  const splitAmongIds: string[] = []
  for (const share of boleta.shares) {
    const mappedId =
      boletaToEventId.get(share.personId) ?? ensurePerson(share.personName, share.colorIndex)
    const amt = Math.max(0, Math.round(share.total))
    if (amt > 0) {
      customShares[mappedId] = (customShares[mappedId] ?? 0) + amt
      if (!splitAmongIds.includes(mappedId)) {
        splitAmongIds.push(mappedId)
      }
    }
  }

  // Check if equal split (still preserve customShares for exactness when itemized or tip/discount differ)
  const newExpense: EventExpense = {
    id: createId('exp'),
    description: boleta.eventName.trim() || 'Boleta',
    amount: boleta.grandTotal,
    paidByPersonId: primaryPayerId,
    splitAmongIds: splitAmongIds.length > 0 ? splitAmongIds : mergedPeople.map((p) => p.id),
    customShares: Object.keys(customShares).length > 0 ? customShares : undefined,
    customPayers: payerEntries.length > 1 ? customPayers : undefined,
    sourceBoletaId: boleta.id,
  }

  const prevExpenses: EventExpense[] = targetEvent
    ? (targetEvent.eventExpenses ?? []).map((ex) => ({
        ...ex,
        splitAmongIds: [...ex.splitAmongIds],
        customShares: ex.customShares ? { ...ex.customShares } : undefined,
        customPayers: ex.customPayers ? { ...ex.customPayers } : undefined,
      }))
    : []

  const mergedExpenses = [...prevExpenses, newExpense]
  const balance = calculateEventBalance({
    people: mergedPeople,
    expenses: mergedExpenses,
  })

  return {
    id: targetEvent ? targetEvent.id : createId('event'),
    kind: 'evento',
    eventName: targetEvent
      ? targetEvent.eventName
      : (newEventName?.trim() || boleta.eventName.trim() || 'Nuevo evento'),
    dateISO: targetEvent ? targetEvent.dateISO : new Date().toISOString(),
    mode: 'by_item',
    people: mergedPeople,
    items: [],
    eventExpenses: mergedExpenses,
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
