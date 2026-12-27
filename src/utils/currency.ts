import {
  EXTERNAL_PAYER_ID,
  type PayerContribution,
  type Person,
  type PersonShare,
  type ReceiptItem,
  type SettlementTransfer,
  type SplitMode,
} from '../types/models'

const clpFormatter = new Intl.NumberFormat('es-CL', {
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
})

/**
 * Formats an integer amount into Chilean Pesos, e.g. 12500 -> "$12.500"
 */
export function formatCLP(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0
  const sign = safe < 0 ? '-' : ''
  return `${sign}$${clpFormatter.format(Math.abs(safe))}`
}

/**
 * Formats an integer without currency sign, e.g. 12500 -> "12.500"
 */
export function formatCLPNumber(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0
  return clpFormatter.format(Math.abs(safe))
}

/**
 * Parses Chilean currency input strings ("$12.500", "12500", "12,500") into integer CLP.
 */
export function parseCLP(raw: string): number {
  const cleaned = raw.replace(/[^\d]/g, '')
  if (!cleaned) return 0
  const parsed = Number.parseInt(cleaned, 10)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Calculates per-person consumed shares accurately in integer CLP for both equal and itemized splits.
 */
export function calculateShares(params: {
  mode: SplitMode
  people: Person[]
  items: ReceiptItem[]
  tipPercent: number
}): {
  subtotal: number
  tipAmount: number
  grandTotal: number
  shares: PersonShare[]
} {
  const { mode, people, items, tipPercent } = params

  const subtotal = items.reduce((acc, item) => acc + Math.max(0, Math.round(item.amount)), 0)
  const tipAmount = Math.round((subtotal * Math.max(0, tipPercent)) / 100)
  const grandTotal = subtotal + tipAmount

  if (people.length === 0) {
    return { subtotal, tipAmount, grandTotal, shares: [] }
  }

  if (mode === 'equal') {
    const exactPerPerson = grandTotal / people.length
    const baseTotal = Math.floor(exactPerPerson)
    const remainder = grandTotal - baseTotal * people.length

    const baseSubtotal = Math.round(subtotal / people.length)
    const shares: PersonShare[] = people.map((person, index) => {
      const total = baseTotal + (index < remainder ? 1 : 0)
      const personTip = Math.max(0, total - baseSubtotal)
      return {
        personId: person.id,
        personName: person.name,
        colorIndex: person.colorIndex,
        subtotal: Math.min(total, baseSubtotal),
        tip: personTip,
        total,
        paidAmount: 0,
        netBalance: -total,
        items: [],
      }
    })

    return { subtotal, tipAmount, grandTotal, shares }
  }

  // Itemized split
  const shareMap = new Map<string, PersonShare>()
  for (const person of people) {
    shareMap.set(person.id, {
      personId: person.id,
      personName: person.name,
      colorIndex: person.colorIndex,
      subtotal: 0,
      tip: 0,
      total: 0,
      paidAmount: 0,
      netBalance: 0,
      items: [],
    })
  }

  for (const item of items) {
    const validAssignees = item.assignedPersonIds.filter((pid) => shareMap.has(pid))
    if (validAssignees.length === 0 || item.amount <= 0) continue

    const count = validAssignees.length
    const base = Math.floor(item.amount / count)
    const remainder = item.amount - base * count

    validAssignees.forEach((pid, idx) => {
      const entry = shareMap.get(pid)
      if (!entry) return
      const portion = base + (idx < remainder ? 1 : 0)
      entry.subtotal += portion
      entry.items.push({
        itemId: item.id,
        name: item.name,
        fullAmount: item.amount,
        shareAmount: portion,
        sharedWithCount: count,
      })
    })
  }

  const shares = people.map((p) => shareMap.get(p.id)!)

  // Distribute tip proportionally to each person's subtotal
  const assignedSubtotal = shares.reduce((acc, s) => acc + s.subtotal, 0)
  if (tipAmount > 0 && assignedSubtotal > 0) {
    let tipAllocated = 0
    shares.forEach((share) => {
      const exactTip = (share.subtotal / assignedSubtotal) * tipAmount
      share.tip = Math.floor(exactTip)
      tipAllocated += share.tip
    })
    let leftover = tipAmount - tipAllocated
    const bySubDesc = [...shares].sort((a, b) => b.subtotal - a.subtotal)
    for (let i = 0; i < bySubDesc.length && leftover > 0; i++) {
      if (bySubDesc[i].subtotal > 0) {
        bySubDesc[i].tip += 1
        leftover -= 1
      }
    }
  }

  shares.forEach((share) => {
    share.total = share.subtotal + share.tip
    share.netBalance = -share.total
  })

  return { subtotal, tipAmount, grandTotal, shares }
}

/**
 * Applies one or more payers' contributions to consumed shares and computes the minimal
 * set of transfers needed to settle all debts accurately in integer CLP.
 */
export function calculateSettlement(params: {
  shares: PersonShare[]
  payers: PayerContribution[]
}): {
  enrichedShares: PersonShare[]
  transfers: SettlementTransfer[]
  totalPaid: number
} {
  const { shares, payers } = params

  const paidById = new Map<string, number>()
  let totalPaid = 0
  for (const payer of payers) {
    const clean = Math.max(0, Math.round(payer.amount))
    paidById.set(payer.personId, (paidById.get(payer.personId) ?? 0) + clean)
    totalPaid += clean
  }

  const enrichedShares: PersonShare[] = shares.map((share) => {
    const paidAmount = paidById.get(share.personId) ?? 0
    return {
      ...share,
      paidAmount,
      netBalance: paidAmount - share.total,
    }
  })

  interface Node {
    id: string
    name: string
    colorIndex: number
    amount: number
  }

  const creditors: Node[] = []
  const debtors: Node[] = []

  // Include external "Yo" if they contributed to the bill
  const externalPaid = paidById.get(EXTERNAL_PAYER_ID) ?? 0
  if (externalPaid > 0) {
    creditors.push({
      id: EXTERNAL_PAYER_ID,
      name: 'Yo',
      colorIndex: 0,
      amount: externalPaid,
    })
  }

  for (const share of enrichedShares) {
    if (share.netBalance > 0) {
      creditors.push({
        id: share.personId,
        name: share.personName,
        colorIndex: share.colorIndex,
        amount: share.netBalance,
      })
    } else if (share.netBalance < 0) {
      debtors.push({
        id: share.personId,
        name: share.personName,
        colorIndex: share.colorIndex,
        amount: Math.abs(share.netBalance),
      })
    }
  }

  // Greedy matching (largest debtor -> largest creditor) minimizes transfer count
  creditors.sort((a, b) => b.amount - a.amount)
  debtors.sort((a, b) => b.amount - a.amount)

  const transfers: SettlementTransfer[] = []
  let cIdx = 0
  let dIdx = 0

  while (cIdx < creditors.length && dIdx < debtors.length) {
    const creditor = creditors[cIdx]
    const debtor = debtors[dIdx]
    const transferAmt = Math.min(creditor.amount, debtor.amount)

    if (transferAmt > 0) {
      transfers.push({
        fromId: debtor.id,
        fromName: debtor.name,
        fromColorIndex: debtor.colorIndex,
        toId: creditor.id,
        toName: creditor.name,
        toColorIndex: creditor.colorIndex,
        amount: transferAmt,
      })
    }

    creditor.amount -= transferAmt
    debtor.amount -= transferAmt

    if (creditor.amount <= 0) cIdx += 1
    if (debtor.amount <= 0) dIdx += 1
  }

  return { enrichedShares, transfers, totalPaid }
}

/**
 * Calculates per-person consumption, total paid per person, net balances,
 * and minimal settlement transfers for an Event with multiple purchases.
 */
export function calculateEventBalance(params: {
  people: Person[]
  expenses: import('../types/models').EventExpense[]
}): {
  grandTotal: number
  shares: PersonShare[]
  payers: PayerContribution[]
  transfers: SettlementTransfer[]
} {
  const { people, expenses } = params

  const shareMap = new Map<string, PersonShare>()
  const paidMap = new Map<string, number>()

  for (const person of people) {
    shareMap.set(person.id, {
      personId: person.id,
      personName: person.name,
      colorIndex: person.colorIndex,
      subtotal: 0,
      tip: 0,
      total: 0,
      paidAmount: 0,
      netBalance: 0,
      items: [],
    })
    paidMap.set(person.id, 0)
  }

  let grandTotal = 0

  for (const exp of expenses) {
    const cleanAmt = Math.max(0, Math.round(exp.amount))
    if (cleanAmt <= 0 || !shareMap.has(exp.paidByPersonId)) continue

    const validSharers = exp.splitAmongIds.filter((pid) => shareMap.has(pid))
    if (validSharers.length === 0) continue

    grandTotal += cleanAmt
    paidMap.set(exp.paidByPersonId, (paidMap.get(exp.paidByPersonId) ?? 0) + cleanAmt)

    const count = validSharers.length
    const base = Math.floor(cleanAmt / count)
    const remainder = cleanAmt - base * count

    validSharers.forEach((pid, idx) => {
      const entry = shareMap.get(pid)
      if (!entry) return
      const portion = base + (idx < remainder ? 1 : 0)
      entry.subtotal += portion
      entry.total += portion
      entry.items.push({
        itemId: exp.id,
        name: exp.description,
        fullAmount: cleanAmt,
        shareAmount: portion,
        sharedWithCount: count,
      })
    })
  }

  const baseShares = people.map((p) => shareMap.get(p.id)!)
  const payers: PayerContribution[] = people
    .map((p) => ({
      personId: p.id,
      personName: p.name,
      amount: paidMap.get(p.id) ?? 0,
    }))
    .filter((p) => p.amount > 0)

  const { enrichedShares, transfers } = calculateSettlement({
    shares: baseShares,
    payers,
  })

  return {
    grandTotal,
    shares: enrichedShares,
    payers,
    transfers,
  }
}

