export type TabId = 'split' | 'debtors' | 'my-debts'

export type ThemeMode = 'light' | 'dark'

export type SplitMode = 'equal' | 'by_item'

export type SplitKind = 'boleta' | 'evento'

export const EXTERNAL_PAYER_ID = '__external_me__'

export interface EventExpense {
  id: string
  description: string
  /** Amount in integer CLP */
  amount: number
  /** Participant ID who paid this purchase (primary payer) */
  paidByPersonId: string
  /** Participant IDs who share the cost of this purchase */
  splitAmongIds: string[]
  /** Exact per-person consumption map (personId -> CLP) when imported from a Boleta */
  customShares?: Record<string, number>
  /** Multi-payer contribution map (personId -> CLP) when imported from a multi-payer Boleta */
  customPayers?: Record<string, number>
  /** Original Boleta split ID when merged into this event */
  sourceBoletaId?: string
}

export interface Person {
  id: string
  name: string
  colorIndex: number
}

export interface ReceiptItem {
  id: string
  name: string
  /** Amount in integer Chilean Pesos (CLP) */
  amount: number
  /** IDs of people assigned to this item */
  assignedPersonIds: string[]
}

export interface PersonItemDetail {
  itemId: string
  name: string
  fullAmount: number
  shareAmount: number
  sharedWithCount: number
}

export interface PayerContribution {
  personId: string
  personName: string
  amount: number
}

export interface SettlementTransfer {
  fromId: string
  fromName: string
  fromColorIndex: number
  toId: string
  toName: string
  toColorIndex: number
  amount: number
}

export type DiscountMode = 'none' | 'percent' | 'amount'

export interface PersonShare {
  personId: string
  personName: string
  colorIndex: number
  subtotal: number
  /** Proportional discount applied to this person in CLP */
  discount?: number
  tip: number
  /** Total consumed (subtotal - discount + tip) */
  total: number
  /** Amount this person paid toward the bill */
  paidAmount: number
  /** paidAmount - total (> 0 means owed money, < 0 means owes money) */
  netBalance: number
  items: PersonItemDetail[]
}

export interface SavedSplit {
  id: string
  kind?: SplitKind
  eventName: string
  dateISO: string
  mode: SplitMode
  people: Person[]
  items: ReceiptItem[]
  eventExpenses?: EventExpense[]
  subtotal: number
  discountMode?: DiscountMode
  discountValue?: number
  discountAmount?: number
  tipIncludesDiscount?: boolean
  tipPercent: number
  tipAmount: number
  grandTotal: number
  /** Single payer legacy reference (null if external or multiple payers) */
  payerPersonId: string | null
  /** One or more payers and how much each paid */
  payers: PayerContribution[]
  /** Minimal transfers needed to settle all balances */
  transfers: SettlementTransfer[]
  shares: PersonShare[]
  createdAt: number
}

export type DebtStatus = 'pending' | 'partial' | 'paid'

export type DebtorSource = 'boleta' | 'evento' | 'manual'

export interface BankDetails {
  holderName: string
  rut: string
  bank: string
  accountType: string
  accountNumber: string
  email: string
}

export interface DebtorEntry {
  id: string
  /** Canonical ID linking multiple debts that belong to the same distinct person */
  personKey: string
  personName: string
  colorIndex: number
  /** Where the debt originated: Boleta, Evento, or manual loan/expense */
  source: DebtorSource
  /** Event name (from split) or reason/motivo (manual) */
  eventName: string
  splitId?: string
  amount: number
  paidAmount: number
  status: DebtStatus
  itemsSummary: string[]
  dateISO: string
  paidAtISO?: string
  createdAt: number
  note?: string
  /** Optional installment plan ("compra o préstamo en cuotas", >= 2) */
  installmentsTotal?: number
  /** 1-based indices of installments already marked as paid */
  installmentsPaid?: number[]
}

export interface MyDebtEntry {
  id: string
  /** Canonical ID linking multiple debts owed to the same distinct creditor */
  personKey: string
  personName: string
  colorIndex: number
  /** Where the debt originated: Boleta, Evento, or manual */
  source: DebtorSource
  /** Event name (from split) or reason/motivo (manual) */
  eventName: string
  splitId?: string
  amount: number
  paidAmount: number
  status: DebtStatus
  itemsSummary: string[]
  dateISO: string
  /** Optional due date in YYYY-MM-DD format */
  dueDateISO?: string
  paidAtISO?: string
  createdAt: number
  note?: string
}

export type CreditorBankMap = Record<string, BankDetails>

