import type { BankDetails, DebtorEntry, MyDebtEntry, SavedSplit } from '../types/models'
import { formatCLP } from './currency'
import {
  getInstallmentAmount,
  getPaidInstallments,
  isInstallmentDebt,
  splitPendingTotals,
} from './installments'

function formatShortDate(dateISO: string): string {
  try {
    const date = new Date(dateISO)
    return new Intl.DateTimeFormat('es-CL', {
      day: 'numeric',
      month: 'short',
    }).format(date)
  } catch {
    return ''
  }
}

/**
 * Generates a friendly, clear WhatsApp reminder message for a debtor's pending balances,
 * optionally appending the user's saved bank transfer details.
 */
export function buildDebtorReminderMessage(params: {
  personName: string
  debts: DebtorEntry[]
  bankDetails?: BankDetails
}): string {
  const { personName, debts, bankDetails } = params
  const pendingDebts = debts.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0)
  const { regularTotal, installmentsTotal } = splitPendingTotals(pendingDebts)
  const firstName = personName.trim().split(/\s+/)[0] || personName

  const lines: string[] = []
  lines.push(`Hola ${firstName} 👋`)
  lines.push(
    pendingDebts.length === 1
      ? 'Te paso el detalle pendiente de VaquitaApp:'
      : 'Te paso el detalle de los saldos pendientes en VaquitaApp:'
  )
  lines.push('')

  for (const debt of pendingDebts) {
    const remaining = Math.max(0, debt.amount - debt.paidAmount)
    const dateStr = formatShortDate(debt.dateISO)
    const dateTag = dateStr ? ` (${dateStr})` : ''
    lines.push(`• *${debt.eventName}*${dateTag}: *${formatCLP(remaining)}*`)
    if (isInstallmentDebt(debt)) {
      const totalC = debt.installmentsTotal!
      const paidC = getPaidInstallments(debt).length
      const perCuota = getInstallmentAmount(debt.amount, totalC, totalC)
      lines.push(`  _(${paidC}/${totalC} cuotas pagadas · ${formatCLP(perCuota)} c/u)_`)
    } else if (debt.paidAmount > 0) {
      lines.push(`  _(original ${formatCLP(debt.amount)}, abonado ${formatCLP(debt.paidAmount)})_`)
    }
    if (debt.itemsSummary.length > 0) {
      lines.push(`  · ${debt.itemsSummary.join(' · ')}`)
    }
    if (debt.note && debt.note.trim()) {
      lines.push(`  · Nota: ${debt.note.trim()}`)
    }
  }

  lines.push('')
  lines.push('──────────────')
  if (regularTotal > 0 || installmentsTotal === 0) {
    lines.push(`*Total pendiente: ${formatCLP(regularTotal)}*`)
  }
  if (installmentsTotal > 0) {
    lines.push(`*En cuotas: ${formatCLP(installmentsTotal)}*`)
  }

  const hasBank =
    bankDetails &&
    Boolean(
      bankDetails.holderName.trim() ||
        bankDetails.bank.trim() ||
        bankDetails.accountNumber.trim() ||
        bankDetails.rut.trim() ||
        bankDetails.email.trim()
    )

  if (hasBank && bankDetails) {
    lines.push('')
    lines.push('🏦 *Datos para transferencia:*')
    if (bankDetails.holderName.trim()) lines.push(`Nombre: ${bankDetails.holderName.trim()}`)
    if (bankDetails.rut.trim()) lines.push(`RUT: ${bankDetails.rut.trim()}`)
    if (bankDetails.bank.trim()) lines.push(`Banco: ${bankDetails.bank.trim()}`)
    if (bankDetails.accountType.trim() || bankDetails.accountNumber.trim()) {
      const acct = [bankDetails.accountType.trim(), bankDetails.accountNumber.trim()]
        .filter(Boolean)
        .join(' · ')
      lines.push(`Cuenta: ${acct}`)
    }
    if (bankDetails.email.trim()) lines.push(`Correo: ${bankDetails.email.trim()}`)
  }

  lines.push('')
  lines.push('¡Gracias! 🙌')

  return lines.join('\n').trim()
}

/**
 * Formats the user's saved bank transfer details for direct WhatsApp sharing.
 */
export function buildBankDetailsWhatsAppMessage(bankDetails: BankDetails): string {
  const lines: string[] = ['🏦 *Mis datos para transferencia:*', '']
  if (bankDetails.holderName.trim()) lines.push(`Nombre: ${bankDetails.holderName.trim()}`)
  if (bankDetails.rut.trim()) lines.push(`RUT: ${bankDetails.rut.trim()}`)
  if (bankDetails.bank.trim()) lines.push(`Banco: ${bankDetails.bank.trim()}`)
  if (bankDetails.accountType.trim() || bankDetails.accountNumber.trim()) {
    const acct = [bankDetails.accountType.trim(), bankDetails.accountNumber.trim()]
      .filter(Boolean)
      .join(' · ')
    lines.push(`Cuenta: ${acct}`)
  }
  if (bankDetails.email.trim()) lines.push(`Correo: ${bankDetails.email.trim()}`)
  return lines.join('\n').trim()
}

/**
 * Formats a creditor's saved bank details into clean plain text for quick copying into a bank app.
 */
export function formatCreditorBankCopyText(bankDetails: BankDetails): string {
  const lines: string[] = []
  if (bankDetails.holderName.trim()) lines.push(`Nombre: ${bankDetails.holderName.trim()}`)
  if (bankDetails.rut.trim()) lines.push(`RUT: ${bankDetails.rut.trim()}`)
  if (bankDetails.bank.trim()) lines.push(`Banco: ${bankDetails.bank.trim()}`)
  if (bankDetails.accountType.trim() || bankDetails.accountNumber.trim()) {
    const acct = [bankDetails.accountType.trim(), bankDetails.accountNumber.trim()]
      .filter(Boolean)
      .join(' · ')
    lines.push(`Cuenta: ${acct}`)
  }
  if (bankDetails.email.trim()) lines.push(`Correo: ${bankDetails.email.trim()}`)
  return lines.join('\n').trim()
}

/**
 * Generates a friendly WhatsApp "Ya te transferí" message for Mis deudas.
 */
export function buildPaymentNoticeMessage(params: {
  personName: string
  debts: MyDebtEntry[]
}): string {
  const { personName, debts } = params
  const pendingDebts = debts.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0)
  const items = pendingDebts.length > 0 ? pendingDebts : debts
  const total = items.reduce(
    (acc, d) => acc + (d.status === 'paid' ? d.amount : Math.max(0, d.amount - d.paidAmount)),
    0
  )
  const firstName = personName.trim().split(/\s+/)[0] || personName

  const lines: string[] = []
  lines.push(`Hola ${firstName} 👋`)
  lines.push(`Te aviso que ya te transferí *${formatCLP(total)}* por:`)
  lines.push('')

  for (const debt of items) {
    const amt = debt.status === 'paid' ? debt.amount : Math.max(0, debt.amount - debt.paidAmount)
    const dateStr = formatShortDate(debt.dateISO)
    const dateTag = dateStr ? ` (${dateStr})` : ''
    lines.push(`• *${debt.eventName}*${dateTag}: *${formatCLP(amt)}*`)
  }

  lines.push('')
  lines.push('¡Avísame si te llegó bien! 🙌')
  return lines.join('\n').trim()
}

/**
 * Generates a clean, well-structured WhatsApp message including consumption,
 * multi-payer contributions, and exact settlement transfers.
 */
export function buildWhatsAppSummary(split: SavedSplit): string {
  const lines: string[] = []
  const dateLabel = formatShortDate(split.dateISO)

  if (split.kind === 'evento' && split.eventExpenses && split.eventExpenses.length > 0) {
    const personById = new Map(split.people.map((p) => [p.id, p.name]))
    lines.push(`🐄 *VaquitaApp — ${split.eventName}*`)
    if (dateLabel) lines.push(`📅 ${dateLabel}`)
    lines.push('')
    lines.push('🛒 *Compras del evento:*')
    for (const exp of split.eventExpenses) {
      const customPayerNames = exp.customPayers
        ? Object.entries(exp.customPayers)
            .filter(([, amt]) => amt > 0)
            .map(([pid]) => personById.get(pid) ?? 'Alguien')
        : []
      const payerText =
        customPayerNames.length > 1
          ? `pagaron ${customPayerNames.join(', ')}`
          : `pagó ${personById.get(exp.paidByPersonId) ?? 'Alguien'}`
      const isFromBoleta = Boolean(exp.customShares && Object.keys(exp.customShares).length > 0)
      const scope = isFromBoleta
        ? 'según boleta'
        : exp.splitAmongIds.length === split.people.length
          ? 'todos'
          : `${exp.splitAmongIds.length} pers.`
      lines.push(`• ${exp.description}: *${formatCLP(exp.amount)}* _(${payerText} · ${scope})_`)
    }
    lines.push('')
    lines.push('📊 *Balance por persona:*')
    for (const share of split.shares) {
      const status =
        share.netBalance > 0
          ? `le deben ${formatCLP(share.netBalance)}`
          : share.netBalance < 0
            ? `debe ${formatCLP(Math.abs(share.netBalance))}`
            : 'al día'
      lines.push(
        `• *${share.personName}:* gastó ${formatCLP(share.paidAmount)} / le toca ${formatCLP(
          share.total
        )} → *${status}*`
      )
    }
    lines.push('')
    if (split.transfers.length > 0) {
      lines.push('💸 *Transferencias para saldar:*')
      for (const tr of split.transfers) {
        lines.push(`• *${tr.fromName}* → *${tr.toName}*: *${formatCLP(tr.amount)}*`)
      }
      lines.push('')
    } else {
      lines.push('✅ ¡Todos quedaron al día, no se necesitan transferencias!')
      lines.push('')
    }
    lines.push('──────────────')
    lines.push(`*Total del evento: ${formatCLP(split.grandTotal)}*`)
    return lines.join('\n').trim()
  }

  const isMultiPayer = split.payers.length > 1

  lines.push(`🐄 *VaquitaApp — ${split.eventName}*`)
  if (dateLabel) {
    lines.push(`📅 ${dateLabel}`)
  }
  lines.push('')

  if (split.mode === 'equal') {
    lines.push(`Consumo en partes iguales (${split.people.length} personas):`)
    lines.push('')
    for (const share of split.shares) {
      const paidTag =
        !isMultiPayer && share.paidAmount > 0
          ? ' _(pagó la cuenta)_'
          : isMultiPayer && share.paidAmount > 0
            ? ` _(pagó ${formatCLP(share.paidAmount)})_`
            : ''
      lines.push(`• *${share.personName}:* ${formatCLP(share.total)}${paidTag}`)
    }
    lines.push('')
  } else {
    lines.push(`Detalle de consumo por persona:`)
    lines.push('')
    for (const share of split.shares) {
      const paidTag =
        !isMultiPayer && share.paidAmount > 0
          ? ' _(pagó)_'
          : isMultiPayer && share.paidAmount > 0
            ? ` _(pagó ${formatCLP(share.paidAmount)})_`
            : ''
      lines.push(`*${share.personName}* — *${formatCLP(share.total)}*${paidTag}`)
      for (const item of share.items) {
        const sharedTag = item.sharedWithCount > 1 ? ` (1/${item.sharedWithCount})` : ''
        lines.push(`  · ${item.name}${sharedTag}: ${formatCLP(item.shareAmount)}`)
      }
      if ((share.discount ?? 0) > 0) {
        lines.push(`  · Descuento: -${formatCLP(share.discount!)}`)
      }
      if (share.tip > 0) {
        lines.push(`  · Propina (${split.tipPercent}%): ${formatCLP(share.tip)}`)
      }
      lines.push('')
    }
  }

  if (isMultiPayer) {
    lines.push('💳 *Quién pagó la cuenta:*')
    for (const payer of split.payers) {
      if (payer.amount > 0) {
        lines.push(`• ${payer.personName}: ${formatCLP(payer.amount)}`)
      }
    }
    lines.push('')
  }

  if (split.transfers.length > 0 && isMultiPayer) {
    lines.push('💸 *Transferencias para saldar:*')
    for (const tr of split.transfers) {
      lines.push(`• *${tr.fromName}* → *${tr.toName}*: *${formatCLP(tr.amount)}*`)
    }
    lines.push('')
  }

  const discAmt = split.discountAmount ?? 0
  lines.push('──────────────')
  if (discAmt > 0 || split.tipAmount > 0) {
    lines.push(`Subtotal: ${formatCLP(split.subtotal)}`)
  }
  if (discAmt > 0) {
    const pctTag =
      split.discountMode === 'percent' && split.discountValue ? ` (${split.discountValue}%)` : ''
    lines.push(`Descuento${pctTag}: -${formatCLP(discAmt)}`)
  }
  if (split.tipAmount > 0) {
    const tipNote =
      discAmt > 0 ? (split.tipIncludesDiscount ? ' · con dcto' : ' · sobre original') : ''
    lines.push(`Propina (${split.tipPercent}%${tipNote}): ${formatCLP(split.tipAmount)}`)
  }
  lines.push(`*Total cuenta: ${formatCLP(split.grandTotal)}*`)

  return lines.join('\n').trim()
}

export function openWhatsAppShare(message: string): void {
  const encoded = encodeURIComponent(message)
  const url = `https://wa.me/?text=${encoded}`
  window.open(url, '_blank', 'noopener,noreferrer')
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
}
