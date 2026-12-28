import {
  EXTERNAL_PAYER_ID,
  type BankDetails,
  type CreditorBankMap,
  type DebtorEntry,
  type DebtorSource,
  type MyDebtEntry,
  type SavedSplit,
  type ThemeMode,
} from '../types/models'
import { formatCLP } from '../utils/currency'

/**
 * Decoupled persistence contract so migrating from LocalStorage to Firestore
 * later only requires swapping the adapter implementation.
 */
export interface StorageAdapter {
  getTheme(): ThemeMode
  setTheme(theme: ThemeMode): void

  getSplits(): SavedSplit[]
  saveSplit(split: SavedSplit): SavedSplit[]
  deleteSplit(splitId: string): SavedSplit[]

  getDebtors(): DebtorEntry[]
  addDebtorsFromSplit(split: SavedSplit): DebtorEntry[]
  saveDebtors(entries: DebtorEntry[]): void

  getMyDebts(): MyDebtEntry[]
  addMyDebtsFromSplit(split: SavedSplit): MyDebtEntry[]
  saveMyDebts(entries: MyDebtEntry[]): void
  removeDebtsForSplit(splitId: string): { debtors: DebtorEntry[]; myDebts: MyDebtEntry[] }

  getBankDetails(): BankDetails
  saveBankDetails(details: BankDetails): void

  getCreditorBanks(): CreditorBankMap
  saveCreditorBank(personKey: string, details: BankDetails): void
}

const KEYS = {
  THEME: 'vaquita_theme',
  SPLITS: 'vaquita_splits_v1',
  DEBTORS: 'vaquita_debtors_v1',
  MY_DEBTS: 'vaquita_my_debts_v1',
  BANK: 'vaquita_bank_details_v1',
  CREDITOR_BANKS: 'vaquita_creditor_banks_v1',
} as const

export const EMPTY_BANK_DETAILS: BankDetails = {
  holderName: '',
  rut: '',
  bank: '',
  accountType: '',
  accountNumber: '',
  email: '',
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

export function normalizeName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

function hydrateDebtorEntry(raw: Partial<DebtorEntry>): DebtorEntry {
  const name = (raw.personName ?? 'Sin nombre').trim()
  const amount = Math.max(0, Math.round(raw.amount ?? 0))
  const paidAmount = Math.max(0, Math.min(amount, Math.round(raw.paidAmount ?? 0)))
  const status =
    raw.status ?? (paidAmount >= amount && amount > 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'pending')
  const source: DebtorSource =
    raw.source ?? (raw.splitId ? 'boleta' : 'manual')

  return {
    id: raw.id ?? createId('debtor'),
    personKey: raw.personKey ?? `pk_${normalizeName(name)}`,
    personName: name,
    colorIndex: typeof raw.colorIndex === 'number' ? raw.colorIndex : 0,
    source,
    eventName: raw.eventName ?? 'Deuda',
    splitId: raw.splitId,
    amount,
    paidAmount,
    status,
    itemsSummary: Array.isArray(raw.itemsSummary) ? raw.itemsSummary : [],
    dateISO: raw.dateISO ?? new Date().toISOString(),
    paidAtISO: raw.paidAtISO,
    createdAt: raw.createdAt ?? Date.now(),
    note: raw.note,
  }
}

function hydrateMyDebtEntry(raw: Partial<MyDebtEntry>): MyDebtEntry {
  const name = (raw.personName ?? 'Sin nombre').trim()
  const amount = Math.max(0, Math.round(raw.amount ?? 0))
  const paidAmount = Math.max(0, Math.min(amount, Math.round(raw.paidAmount ?? 0)))
  const status =
    raw.status ?? (paidAmount >= amount && amount > 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'pending')
  const source: DebtorSource =
    raw.source ?? (raw.splitId ? 'boleta' : 'manual')

  return {
    id: raw.id ?? createId('mydebt'),
    personKey: raw.personKey ?? `pk_${normalizeName(name)}`,
    personName: name,
    colorIndex: typeof raw.colorIndex === 'number' ? raw.colorIndex : 0,
    source,
    eventName: raw.eventName ?? 'Deuda',
    splitId: raw.splitId,
    amount,
    paidAmount,
    status,
    itemsSummary: Array.isArray(raw.itemsSummary) ? raw.itemsSummary : [],
    dateISO: raw.dateISO ?? new Date().toISOString(),
    dueDateISO: raw.dueDateISO || undefined,
    paidAtISO: raw.paidAtISO,
    createdAt: raw.createdAt ?? Date.now(),
    note: raw.note,
  }
}

function getMyIds(split: SavedSplit): { myIds: Set<string>; hasYoParticipant: boolean } {
  const yoPerson = split.people.find((p) => p.name.trim().toLowerCase() === 'yo')
  const myIds = new Set<string>([EXTERNAL_PAYER_ID])
  if (yoPerson) myIds.add(yoPerson.id)
  return { myIds, hasYoParticipant: Boolean(yoPerson) }
}

/**
 * Selects which settlement transfers represent money the app owner ("Yo") owes others ("Mis deudas").
 */
export function selectMyDebtTransfers(split: SavedSplit) {
  const transfers = split.transfers ?? []
  if (transfers.length === 0) return []
  const { myIds } = getMyIds(split)
  return transfers.filter((t) => myIds.has(t.fromId) && !myIds.has(t.toId))
}

/**
 * Selects which settlement transfers represent money owed to the app owner ("Deudores"):
 * - If external "Yo" or a participant named "Yo" is a creditor, record transfers owed to "Yo".
 * - If "Yo" is in the split and owes money (not owed), return [] so those go strictly to "Mis deudas".
 * - Otherwise record transfers where "Yo" is not the debtor.
 */
export function selectDebtorTransfers(split: SavedSplit) {
  const transfers = split.transfers ?? []
  if (transfers.length === 0) return []

  const { myIds, hasYoParticipant } = getMyIds(split)
  const owedToMe = transfers.filter((t) => myIds.has(t.toId) && !myIds.has(t.fromId))
  if (owedToMe.length > 0) {
    return owedToMe
  }

  const owedByMe = transfers.filter((t) => myIds.has(t.fromId) && !myIds.has(t.toId))
  if (hasYoParticipant && owedByMe.length > 0) {
    return []
  }

  return transfers.filter((t) => !myIds.has(t.fromId))
}

class LocalStorageAdapter implements StorageAdapter {
  getTheme(): ThemeMode {
    try {
      const stored = localStorage.getItem(KEYS.THEME)
      if (stored === 'light' || stored === 'dark') return stored
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark'
      }
    } catch {
      // Fallback to light
    }
    return 'light'
  }

  setTheme(theme: ThemeMode): void {
    try {
      localStorage.setItem(KEYS.THEME, theme)
    } catch {
      // Ignore storage quota errors
    }
  }

  getSplits(): SavedSplit[] {
    try {
      return safeParse<SavedSplit[]>(localStorage.getItem(KEYS.SPLITS), [])
    } catch {
      return []
    }
  }

  saveSplit(split: SavedSplit): SavedSplit[] {
    const existing = this.getSplits()
    const filtered = existing.filter((s) => s.id !== split.id)
    const next = [split, ...filtered]
    try {
      localStorage.setItem(KEYS.SPLITS, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors
    }
    return next
  }

  deleteSplit(splitId: string): SavedSplit[] {
    const next = this.getSplits().filter((s) => s.id !== splitId)
    try {
      localStorage.setItem(KEYS.SPLITS, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors
    }
    return next
  }

  getDebtors(): DebtorEntry[] {
    try {
      const raw = safeParse<Partial<DebtorEntry>[]>(localStorage.getItem(KEYS.DEBTORS), [])
      return raw.map(hydrateDebtorEntry)
    } catch {
      return []
    }
  }

  saveDebtors(entries: DebtorEntry[]): void {
    try {
      localStorage.setItem(KEYS.DEBTORS, JSON.stringify(entries))
    } catch {
      // Ignore storage quota errors
    }
  }

  addDebtorsFromSplit(split: SavedSplit): DebtorEntry[] {
    const current = this.getDebtors()
    const withoutSameSplit = current.filter((entry) => entry.splitId !== split.id)

    // Reuse existing personKey when exact normalized name already exists
    const existingKeyByNorm = new Map<string, { key: string; name: string; colorIndex: number }>()
    for (const entry of withoutSameSplit) {
      const norm = normalizeName(entry.personName)
      if (!existingKeyByNorm.has(norm)) {
        existingKeyByNorm.set(norm, {
          key: entry.personKey,
          name: entry.personName,
          colorIndex: entry.colorIndex,
        })
      }
    }

    const relevantTransfers = selectDebtorTransfers(split)
    const shareByPerson = new Map(split.shares.map((s) => [s.personId, s]))
    const uniqueCreditors = new Set(relevantTransfers.map((t) => t.toId))
    const source: DebtorSource = split.kind === 'evento' ? 'evento' : 'boleta'

    const newEntries: DebtorEntry[] = relevantTransfers.map((transfer) => {
      const share = shareByPerson.get(transfer.fromId)
      const itemsSummary: string[] =
        split.mode === 'equal'
          ? [`División en partes iguales (${split.people.length} pers.)`]
          : (share?.items ?? []).map((item) =>
              item.sharedWithCount > 1
                ? `${item.name} (1/${item.sharedWithCount})`
                : item.name
            )

      if (share && share.paidAmount > 0) {
        itemsSummary.push(
          source === 'evento'
            ? `Gastó ${formatCLP(share.paidAmount)} en el evento`
            : `Aportó ${formatCLP(share.paidAmount)} en la cuenta`
        )
      }
      if (uniqueCreditors.size > 1) {
        itemsSummary.push(`Transferir a ${transfer.toName}`)
      }

      const norm = normalizeName(transfer.fromName)
      const matched = existingKeyByNorm.get(norm)

      return {
        id: createId('debtor'),
        personKey: matched?.key ?? `pk_${norm}`,
        personName: matched?.name ?? transfer.fromName,
        colorIndex: matched?.colorIndex ?? transfer.fromColorIndex,
        source,
        eventName: split.eventName,
        splitId: split.id,
        amount: transfer.amount,
        paidAmount: 0,
        status: 'pending',
        itemsSummary,
        dateISO: split.dateISO,
        createdAt: Date.now(),
      }
    })

    const merged = [...newEntries, ...withoutSameSplit]
    this.saveDebtors(merged)
    return merged
  }

  getMyDebts(): MyDebtEntry[] {
    try {
      const raw = safeParse<Partial<MyDebtEntry>[]>(localStorage.getItem(KEYS.MY_DEBTS), [])
      return raw.map(hydrateMyDebtEntry)
    } catch {
      return []
    }
  }

  saveMyDebts(entries: MyDebtEntry[]): void {
    try {
      localStorage.setItem(KEYS.MY_DEBTS, JSON.stringify(entries))
    } catch {
      // Ignore storage quota errors
    }
  }

  addMyDebtsFromSplit(split: SavedSplit): MyDebtEntry[] {
    const current = this.getMyDebts()
    const withoutSameSplit = current.filter((entry) => entry.splitId !== split.id)

    const existingKeyByNorm = new Map<string, { key: string; name: string; colorIndex: number }>()
    for (const entry of withoutSameSplit) {
      const norm = normalizeName(entry.personName)
      if (!existingKeyByNorm.has(norm)) {
        existingKeyByNorm.set(norm, {
          key: entry.personKey,
          name: entry.personName,
          colorIndex: entry.colorIndex,
        })
      }
    }

    const relevantTransfers = selectMyDebtTransfers(split)
    const shareByPerson = new Map(split.shares.map((s) => [s.personId, s]))
    const source: DebtorSource = split.kind === 'evento' ? 'evento' : 'boleta'

    const newEntries: MyDebtEntry[] = relevantTransfers.map((transfer) => {
      const myShare = shareByPerson.get(transfer.fromId)
      const itemsSummary: string[] =
        split.mode === 'equal'
          ? [`División en partes iguales (${split.people.length} pers.)`]
          : (myShare?.items ?? []).map((item) =>
              item.sharedWithCount > 1
                ? `${item.name} (1/${item.sharedWithCount})`
                : item.name
            )

      if (myShare && myShare.paidAmount > 0) {
        itemsSummary.push(
          source === 'evento'
            ? `Aporté ${formatCLP(myShare.paidAmount)} en el evento`
            : `Aporté ${formatCLP(myShare.paidAmount)} en la cuenta`
        )
      }

      const norm = normalizeName(transfer.toName)
      const matched = existingKeyByNorm.get(norm)

      return {
        id: createId('mydebt'),
        personKey: matched?.key ?? `pk_${norm}`,
        personName: matched?.name ?? transfer.toName,
        colorIndex: matched?.colorIndex ?? transfer.toColorIndex,
        source,
        eventName: split.eventName,
        splitId: split.id,
        amount: transfer.amount,
        paidAmount: 0,
        status: 'pending',
        itemsSummary,
        dateISO: split.dateISO,
        createdAt: Date.now(),
      }
    })

    const merged = [...newEntries, ...withoutSameSplit]
    this.saveMyDebts(merged)
    return merged
  }

  removeDebtsForSplit(splitId: string): { debtors: DebtorEntry[]; myDebts: MyDebtEntry[] } {
    const nextDebtors = this.getDebtors().filter((entry) => entry.splitId !== splitId)
    const nextMyDebts = this.getMyDebts().filter((entry) => entry.splitId !== splitId)
    this.saveDebtors(nextDebtors)
    this.saveMyDebts(nextMyDebts)
    return { debtors: nextDebtors, myDebts: nextMyDebts }
  }

  getBankDetails(): BankDetails {
    try {
      const parsed = safeParse<Partial<BankDetails>>(localStorage.getItem(KEYS.BANK), {})
      return { ...EMPTY_BANK_DETAILS, ...parsed }
    } catch {
      return { ...EMPTY_BANK_DETAILS }
    }
  }

  saveBankDetails(details: BankDetails): void {
    try {
      localStorage.setItem(KEYS.BANK, JSON.stringify(details))
    } catch {
      // Ignore storage quota errors
    }
  }

  getCreditorBanks(): CreditorBankMap {
    try {
      const raw = safeParse<Record<string, Partial<BankDetails>>>(
        localStorage.getItem(KEYS.CREDITOR_BANKS),
        {}
      )
      const result: CreditorBankMap = {}
      for (const [k, v] of Object.entries(raw)) {
        result[k] = { ...EMPTY_BANK_DETAILS, ...v }
      }
      return result
    } catch {
      return {}
    }
  }

  saveCreditorBank(personKey: string, details: BankDetails): void {
    const current = this.getCreditorBanks()
    const next: CreditorBankMap = { ...current, [personKey]: details }
    try {
      localStorage.setItem(KEYS.CREDITOR_BANKS, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors
    }
  }
}

export const storageService: StorageAdapter = new LocalStorageAdapter()
export { createId }

