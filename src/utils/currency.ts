import {
  EXTERNAL_PAYER_ID,
  type DiscountMode,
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
 * Distributes an integer CLP amount proportionally across weights using largest-remainder rounding
 * so the sum of allocations ALWAYS equals `total` to the exact peso.
 */
function allocateByWeights(total: number, weights: number[]): number[] {
  const n = weights.length
  const out = new Array<number>(n).fill(0)
  if (n === 0 || total <= 0) return out

  const weightSum = weights.reduce((acc, w) => acc + Math.max(0, w), 0)
  if (weightSum <= 0) {
    const base = Math.floor(total / n)
    const rem = total - base * n
    return out.map((_, idx) => base + (idx < rem ? 1 : 0))
  }

  const parts = weights.map((w, idx) => {
    const exact = (Math.max(0, w) / weightSum) * total
    const floorVal = Math.floor(exact)
    return { idx, floorVal, frac: exact - floorVal, weight: w }
  })

  let allocated = 0
  for (const p of parts) {
    out[p.idx] = p.floorVal
    allocated += p.floorVal
  }

  let leftover = total - allocated
  const ranked = [...parts].sort((a, b) => b.frac - a.frac || b.weight - a.weight)
  for (let i = 0; i < ranked.length && leftover > 0; i++) {
    if (ranked[i].weight > 0) {
      out[ranked[i].idx] += 1
      leftover -= 1
    }
  }

  return out
}

/**
 * Calculates per-person consumed shares accurately in integer CLP for both equal and itemized splits,
 * supporting percentage or fixed CLP discounts and tip calculated on either the original or discounted subtotal.
 */
export function calculateShares(params: {
  mode: SplitMode
  people: Person[]
  items: ReceiptItem[]
  tipPercent: number
  discountMode?: DiscountMode
  discountValue?: number
  tipIncludesDiscount?: boolean
}): {
  subtotal: number
  discountAmount: number
  discountedSubtotal: number
  tipAmount: number
  grandTotal: number
  shares: PersonShare[]
} {
  const {
    mode,
    people,
    items,
    tipPercent,
    discountMode = 'none',
    discountValue = 0,
    tipIncludesDiscount = false,
  } = params

  const subtotal = items.reduce((acc, item) => acc + Math.max(0, Math.round(item.amount)), 0)

  let discountAmount = 0
  if (discountMode === 'percent') {
    const pct = Math.max(0, Math.min(100, discountValue))
    discountAmount = Math.min(subtotal, Math.round((subtotal * pct) / 100))
  } else if (discountMode === 'amount') {
    discountAmount = Math.min(subtotal, Math.max(0, Math.round(discountValue)))
  }

  const discountedSubtotal = Math.max(0, subtotal - discountAmount)
  const tipBase = tipIncludesDiscount ? discountedSubtotal : subtotal
  const tipAmount = Math.round((tipBase * Math.max(0, tipPercent)) / 100)
  const grandTotal = discountedSubtotal + tipAmount

  if (people.length === 0) {
    return { subtotal, discountAmount, discountedSubtotal, tipAmount, grandTotal, shares: [] }
  }

  if (mode === 'equal') {
    const equalWeights = people.map(() => 1)
    const subParts = allocateByWeights(subtotal, equalWeights)
    const discParts = allocateByWeights(discountAmount, equalWeights)
    const tipParts = allocateByWeights(tipAmount, equalWeights)

    const shares: PersonShare[] = people.map((person, index) => {
      const personSub = subParts[index]
      const personDisc = Math.min(personSub, discParts[index])
      const personTip = tipParts[index]
      const total = Math.max(0, personSub - personDisc + personTip)
      return {
        personId: person.id,
        personName: person.name,
        colorIndex: person.colorIndex,
        subtotal: personSub,
        discount: personDisc,
        tip: personTip,
        total,
        paidAmount: 0,
        netBalance: -total,
        items: [],
      }
    })

    return { subtotal, discountAmount, discountedSubtotal, tipAmount, grandTotal, shares }
  }

  // Itemized split
  const shareMap = new Map<string, PersonShare>()
  for (const person of people) {
    shareMap.set(person.id, {
      personId: person.id,
      personName: person.name,
      colorIndex: person.colorIndex,
      subtotal: 0,
      discount: 0,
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
  const subWeights = shares.map((s) => s.subtotal)
  const assignedSubtotal = subWeights.reduce((acc, w) => acc + w, 0)

  // Proportional discount allocation
  if (discountAmount > 0 && assignedSubtotal > 0) {
    const discParts = allocateByWeights(discountAmount, subWeights)
    shares.forEach((share, idx) => {
      share.discount = Math.min(share.subtotal, discParts[idx])
    })
  }

  // Proportional tip allocation (using net subtotal if tip includes discount, else original subtotal)
  if (tipAmount > 0 && assignedSubtotal > 0) {
    const tipWeights = tipIncludesDiscount
      ? shares.map((s) => Math.max(0, s.subtotal - (s.discount ?? 0)))
      : subWeights
    const tipParts = allocateByWeights(tipAmount, tipWeights)
    shares.forEach((share, idx) => {
      share.tip = tipParts[idx]
    })
  }

  shares.forEach((share) => {
    share.total = Math.max(0, share.subtotal - (share.discount ?? 0) + share.tip)
    share.netBalance = -share.total
  })

  return { subtotal, discountAmount, discountedSubtotal, tipAmount, grandTotal, shares }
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
    if (cleanAmt <= 0) continue

    const hasCustomPayers =
      exp.customPayers && Object.keys(exp.customPayers).length > 0
    const hasCustomShares =
      exp.customShares && Object.keys(exp.customShares).length > 0

    if (!hasCustomPayers && !shareMap.has(exp.paidByPersonId)) continue

    if (hasCustomShares && exp.customShares) {
      const validCustomEntries = Object.entries(exp.customShares).filter(
        ([pid, amt]) => shareMap.has(pid) && Math.round(amt) > 0
      )
      if (validCustomEntries.length === 0) continue

      const customSum = validCustomEntries.reduce((acc, [, amt]) => acc + Math.round(amt), 0)
      grandTotal += customSum

      if (hasCustomPayers && exp.customPayers) {
        for (const [pid, pAmt] of Object.entries(exp.customPayers)) {
          const cleanP = Math.max(0, Math.round(pAmt))
          if (cleanP > 0 && shareMap.has(pid)) {
            paidMap.set(pid, (paidMap.get(pid) ?? 0) + cleanP)
          }
        }
      } else if (shareMap.has(exp.paidByPersonId)) {
        paidMap.set(exp.paidByPersonId, (paidMap.get(exp.paidByPersonId) ?? 0) + customSum)
      }

      const sharerCount = validCustomEntries.length
      for (const [pid, rawPortion] of validCustomEntries) {
        const entry = shareMap.get(pid)
        if (!entry) continue
        const portion = Math.round(rawPortion)
        entry.subtotal += portion
        entry.total += portion
        entry.items.push({
          itemId: exp.id,
          name: exp.description,
          fullAmount: customSum,
          shareAmount: portion,
          sharedWithCount: sharerCount > 1 ? 1 : 1,
        })
      }
      continue
    }

    const validSharers = exp.splitAmongIds.filter((pid) => shareMap.has(pid))
    if (validSharers.length === 0) continue

    grandTotal += cleanAmt
    if (hasCustomPayers && exp.customPayers) {
      for (const [pid, pAmt] of Object.entries(exp.customPayers)) {
        const cleanP = Math.max(0, Math.round(pAmt))
        if (cleanP > 0 && shareMap.has(pid)) {
          paidMap.set(pid, (paidMap.get(pid) ?? 0) + cleanP)
        }
      }
    } else {
      paidMap.set(exp.paidByPersonId, (paidMap.get(exp.paidByPersonId) ?? 0) + cleanAmt)
    }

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

