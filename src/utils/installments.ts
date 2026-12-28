import type { DebtorEntry } from '../types/models'

/**
 * Returns true if the debt entry is an installment purchase or loan (>= 2 cuotas).
 */
export function isInstallmentDebt(entry: Pick<DebtorEntry, 'installmentsTotal'>): boolean {
  return typeof entry.installmentsTotal === 'number' && entry.installmentsTotal >= 2
}

/**
 * Exact integer CLP amount for a given 1-based installment index.
 * Distributes any rounding remainder across the first cuotas so the sum equals totalAmount exactly.
 */
export function getInstallmentAmount(
  totalAmount: number,
  totalCount: number,
  index1Based: number
): number {
  const safeTotal = Math.max(0, Math.round(totalAmount))
  if (totalCount <= 1) return safeTotal
  const base = Math.floor(safeTotal / totalCount)
  const rem = safeTotal - base * totalCount
  return base + (index1Based >= 1 && index1Based <= rem ? 1 : 0)
}

/**
 * Returns the sanitized, sorted 1-based list of paid installment indices for a debt.
 */
export function getPaidInstallments(
  entry: Pick<DebtorEntry, 'installmentsTotal' | 'installmentsPaid' | 'status'>
): number[] {
  const total = entry.installmentsTotal ?? 0
  if (total < 2) return []
  if (entry.status === 'paid') {
    return Array.from({ length: total }, (_, i) => i + 1)
  }
  const unique = new Set<number>()
  for (const idx of entry.installmentsPaid ?? []) {
    if (Number.isInteger(idx) && idx >= 1 && idx <= total) {
      unique.add(idx)
    }
  }
  return Array.from(unique).sort((a, b) => a - b)
}

/**
 * Computes exact CLP paidAmount from a list of 1-based paid installment indices.
 */
export function computeInstallmentsPaidAmount(
  totalAmount: number,
  totalCount: number,
  paidIndices: number[]
): number {
  if (totalCount < 2) return 0
  let sum = 0
  for (const idx of paidIndices) {
    if (idx >= 1 && idx <= totalCount) {
      sum += getInstallmentAmount(totalAmount, totalCount, idx)
    }
  }
  return Math.min(Math.max(0, Math.round(totalAmount)), sum)
}

/**
 * Toggles a single 1-based installment index on a DebtorEntry and returns the updated entry.
 */
export function toggleInstallmentOnEntry(
  entry: DebtorEntry,
  installmentIndex: number,
  nowISO = new Date().toISOString()
): { updated: DebtorEntry; isNowFullyPaid: boolean; wasMarkedPaid: boolean } {
  const total = entry.installmentsTotal ?? 0
  if (total < 2 || installmentIndex < 1 || installmentIndex > total) {
    return { updated: entry, isNowFullyPaid: entry.status === 'paid', wasMarkedPaid: false }
  }

  const currentPaid = getPaidInstallments(entry)
  const alreadyPaid = currentPaid.includes(installmentIndex)
  const nextPaidList = alreadyPaid
    ? currentPaid.filter((i) => i !== installmentIndex)
    : [...currentPaid, installmentIndex].sort((a, b) => a - b)

  const isNowFullyPaid = nextPaidList.length >= total
  const nextPaidAmount = isNowFullyPaid
    ? entry.amount
    : computeInstallmentsPaidAmount(entry.amount, total, nextPaidList)

  const updated: DebtorEntry = {
    ...entry,
    installmentsPaid: nextPaidList,
    paidAmount: nextPaidAmount,
    status: isNowFullyPaid ? 'paid' : nextPaidAmount > 0 ? 'partial' : 'pending',
    paidAtISO: isNowFullyPaid ? nowISO : undefined,
  }

  return {
    updated,
    isNowFullyPaid,
    wasMarkedPaid: !alreadyPaid,
  }
}

/**
 * Splits pending debtor entries into regular (non-installment) vs. installment remaining totals.
 */
export function splitPendingTotals(entries: DebtorEntry[]): {
  regularTotal: number
  installmentsTotal: number
  installmentsCount: number
} {
  let regularTotal = 0
  let installmentsTotal = 0
  let installmentsCount = 0

  for (const entry of entries) {
    if (entry.status === 'paid') continue
    const rem = Math.max(0, entry.amount - entry.paidAmount)
    if (rem <= 0) continue
    if (isInstallmentDebt(entry)) {
      installmentsTotal += rem
      installmentsCount += 1
    } else {
      regularTotal += rem
    }
  }

  return { regularTotal, installmentsTotal, installmentsCount }
}
