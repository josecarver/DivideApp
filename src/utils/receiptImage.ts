import type { BankDetails, DebtorEntry, MyDebtEntry, SavedSplit } from '../types/models'
import { formatCLP } from './currency'
import {
  getInstallmentAmount,
  getPaidInstallments,
  isInstallmentDebt,
  splitPendingTotals,
} from './installments'
import type { SettleUpCalculation } from './settleUp'

export type ReceiptSharePayload =
  | {
      kind: 'split'
      split: SavedSplit
    }
  | {
      kind: 'debtor'
      personName: string
      debts: DebtorEntry[]
      bankDetails?: BankDetails
      isPaid?: boolean
    }
  | {
      kind: 'my-debt'
      personName: string
      debts: MyDebtEntry[]
      isPaid: boolean
    }
  | {
      kind: 'settle-up'
      calculation: SettleUpCalculation
      isPaid?: boolean
    }

export interface GeneratedReceiptImage {
  blob: Blob
  file: File
  dataUrl: string
  filename: string
}

interface ReceiptLine {
  type:
    | 'section'
    | 'item'
    | 'subitem'
    | 'kv'
    | 'total'
    | 'cuotas-total'
    | 'divider'
    | 'spacer'
    | 'note'
    | 'transfer'
  left?: string
  right?: string
  accent?: 'teal' | 'cuotas' | 'success' | 'danger' | 'muted'
  bold?: boolean
}

export interface ReceiptDocument {
  badge: string
  title: string
  subtitle: string
  dateLabel: string
  isPaid: boolean
  paidDateLabel?: string
  lines: ReceiptLine[]
  filename: string
}

function formatReceiptDate(dateISO?: string): string {
  try {
    const d = dateISO ? new Date(dateISO) : new Date()
    if (Number.isNaN(d.getTime())) return ''
    return new Intl.DateTimeFormat('es-CL', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(d)
  } catch {
    return ''
  }
}

function slugifyFilename(raw: string): string {
  const clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return `vaquita-${clean || 'boleta'}.png`
}

/**
 * Pure builder turning any Split, Debtor, or MyDebt payload into structured receipt lines.
 * Exported for unit testing.
 */
export function buildReceiptDocument(payload: ReceiptSharePayload): ReceiptDocument {
  const lines: ReceiptLine[] = []

  if (payload.kind === 'split') {
    const { split } = payload
    const isEvento = split.kind === 'evento'
    const isMultiPayer = isEvento || split.payers.length > 1
    const dateLabel = formatReceiptDate(split.dateISO)

    if (isEvento && split.eventExpenses && split.eventExpenses.length > 0) {
      const personById = new Map(split.people.map((p) => [p.id, p.name]))
      lines.push({ type: 'section', left: 'COMPRAS DEL EVENTO' })
      for (const exp of split.eventExpenses) {
        const customPayers = exp.customPayers
          ? Object.entries(exp.customPayers)
              .filter(([, amt]) => amt > 0)
              .map(([pid]) => personById.get(pid) ?? 'Alguien')
          : []
        const payerText =
          customPayers.length > 1
            ? `Pagaron: ${customPayers.join(', ')}`
            : `Pagó: ${personById.get(exp.paidByPersonId) ?? 'Alguien'}`
        lines.push({
          type: 'item',
          left: exp.description,
          right: formatCLP(exp.amount),
          bold: true,
        })
        lines.push({
          type: 'subitem',
          left: `${payerText}${exp.customShares ? ' · según boleta' : ''}`,
        })
      }
      lines.push({ type: 'divider' })
    }

    lines.push({
      type: 'section',
      left: isEvento ? 'BALANCE POR PERSONA' : 'DETALLE POR PERSONA',
    })

    for (const share of split.shares) {
      const rightLabel = isMultiPayer
        ? share.netBalance > 0
          ? `+${formatCLP(share.netBalance)}`
          : share.netBalance < 0
            ? `-${formatCLP(Math.abs(share.netBalance))}`
            : '$0'
        : formatCLP(share.total)

      const rightAccent: ReceiptLine['accent'] = isMultiPayer
        ? share.netBalance > 0
          ? 'success'
          : share.netBalance < 0
            ? 'danger'
            : 'muted'
        : undefined

      lines.push({
        type: 'item',
        left: share.personName,
        right: rightLabel,
        bold: true,
        accent: rightAccent,
      })

      if (!isEvento && split.mode === 'by_item') {
        for (const it of share.items) {
          const frac = it.sharedWithCount > 1 ? ` (1/${it.sharedWithCount})` : ''
          lines.push({
            type: 'subitem',
            left: `${it.name}${frac}`,
            right: formatCLP(it.shareAmount),
          })
        }
        if ((share.discount ?? 0) > 0) {
          lines.push({
            type: 'subitem',
            left: 'Descuento',
            right: `-${formatCLP(share.discount!)}`,
            accent: 'success',
          })
        }
        if (share.tip > 0) {
          lines.push({
            type: 'subitem',
            left: `Propina (${split.tipPercent}%)`,
            right: formatCLP(share.tip),
          })
        }
      } else if (!isEvento && split.mode === 'equal') {
        lines.push({
          type: 'subitem',
          left: `Parte igual (${split.people.length} pers.)`,
          right: formatCLP(share.total),
        })
      }

      if (isMultiPayer) {
        const statusTxt =
          share.netBalance > 0
            ? 'Le deben'
            : share.netBalance < 0
              ? 'Debe transferir'
              : 'Al día'
        lines.push({
          type: 'subitem',
          left: `${isEvento ? 'Gastó' : 'Pagó'} ${formatCLP(share.paidAmount)} · Consumo ${formatCLP(share.total)}`,
          right: statusTxt,
        })
      } else if (share.paidAmount > 0) {
        lines.push({
          type: 'subitem',
          left: 'Pagó la cuenta',
          accent: 'teal',
        })
      }
    }

    lines.push({ type: 'divider' })

    if (!isEvento && ((split.discountAmount ?? 0) > 0 || split.tipAmount > 0)) {
      lines.push({ type: 'kv', left: 'Subtotal', right: formatCLP(split.subtotal) })
      if ((split.discountAmount ?? 0) > 0) {
        lines.push({
          type: 'kv',
          left: 'Descuento',
          right: `-${formatCLP(split.discountAmount!)}`,
          accent: 'success',
        })
      }
      if (split.tipAmount > 0) {
        lines.push({
          type: 'kv',
          left: `Propina (${split.tipPercent}%)`,
          right: formatCLP(split.tipAmount),
        })
      }
    }

    lines.push({
      type: 'total',
      left: isEvento ? 'TOTAL EVENTO' : 'TOTAL CUENTA',
      right: formatCLP(split.grandTotal),
    })

    if (split.transfers.length > 0) {
      lines.push({ type: 'divider' })
      lines.push({ type: 'section', left: 'TRANSFERENCIAS PARA SALDAR' })
      for (const tr of split.transfers) {
        lines.push({
          type: 'transfer',
          left: `${tr.fromName}  →  ${tr.toName}`,
          right: formatCLP(tr.amount),
        })
      }
    }

    return {
      badge: isEvento ? 'BALANCE DE EVENTO' : 'BOLETA DIVIDIDA',
      title: split.eventName || (isEvento ? 'Evento' : 'Boleta'),
      subtitle: isEvento
        ? `${(split.eventExpenses ?? []).length} compras · ${split.people.length} personas`
        : `${split.people.length} personas · ${split.mode === 'equal' ? 'Todos por igual' : 'Por producto'}`,
      dateLabel,
      isPaid: false,
      lines,
      filename: slugifyFilename(split.eventName || 'boleta'),
    }
  }

  if (payload.kind === 'debtor') {
    const isPaid = Boolean(payload.isPaid)
    const relevantDebts = isPaid
      ? payload.debts
      : payload.debts.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0)
    const items = relevantDebts.length > 0 ? relevantDebts : payload.debts
    const { regularTotal, installmentsTotal } = splitPendingTotals(items)
    const paidSum = items.reduce((acc, d) => acc + d.amount, 0)

    lines.push({
      type: 'section',
      left: isPaid ? 'DETALLE PAGADO' : 'DETALLE PENDIENTE',
    })

    for (const debt of items) {
      const displayAmt = isPaid ? debt.amount : Math.max(0, debt.amount - debt.paidAmount)
      const cuotas = isInstallmentDebt(debt)
      lines.push({
        type: 'item',
        left: debt.eventName,
        right: formatCLP(displayAmt),
        bold: true,
        accent: cuotas && !isPaid ? 'cuotas' : undefined,
      })

      if (cuotas) {
        const totalC = debt.installmentsTotal!
        const paidC = isPaid ? totalC : getPaidInstallments(debt).length
        const perCuota = getInstallmentAmount(debt.amount, totalC, totalC)
        lines.push({
          type: 'subitem',
          left: `${paidC}/${totalC} cuotas · ${formatCLP(perCuota)} c/u`,
          right: formatReceiptDate(debt.dateISO),
          accent: 'cuotas',
        })
      } else {
        const subLeft =
          !isPaid && debt.paidAmount > 0
            ? `Original ${formatCLP(debt.amount)} · Abono ${formatCLP(debt.paidAmount)}`
            : formatReceiptDate(debt.dateISO)
        lines.push({
          type: 'subitem',
          left: subLeft,
          right: !isPaid && debt.paidAmount > 0 ? formatReceiptDate(debt.dateISO) : undefined,
        })
      }

      if (debt.note && debt.note.trim()) {
        lines.push({ type: 'note', left: `Nota: ${debt.note.trim()}` })
      }
    }

    lines.push({ type: 'divider' })

    if (isPaid) {
      lines.push({
        type: 'total',
        left: 'TOTAL PAGADO',
        right: formatCLP(paidSum),
        accent: 'success',
      })
    } else {
      if (regularTotal > 0 || installmentsTotal === 0) {
        lines.push({
          type: 'total',
          left: 'TOTAL POR COBRAR',
          right: formatCLP(regularTotal),
        })
      }
      if (installmentsTotal > 0) {
        lines.push({
          type: 'cuotas-total',
          left: 'EN CUOTAS',
          right: formatCLP(installmentsTotal),
        })
      }
    }

    // Append bank details for unpaid cobros when configured
    const b = payload.bankDetails
    const hasBank =
      !isPaid &&
      b &&
      Boolean(
        b.holderName.trim() ||
          b.bank.trim() ||
          b.accountNumber.trim() ||
          b.rut.trim() ||
          b.email.trim()
      )

    if (hasBank && b) {
      lines.push({ type: 'divider' })
      lines.push({ type: 'section', left: 'DATOS DE TRANSFERENCIA' })
      if (b.holderName.trim()) lines.push({ type: 'kv', left: 'Titular', right: b.holderName.trim() })
      if (b.rut.trim()) lines.push({ type: 'kv', left: 'RUT', right: b.rut.trim() })
      if (b.bank.trim()) lines.push({ type: 'kv', left: 'Banco', right: b.bank.trim() })
      if (b.accountType.trim() || b.accountNumber.trim()) {
        lines.push({
          type: 'kv',
          left: b.accountType.trim() || 'Cuenta',
          right: b.accountNumber.trim() || b.accountType.trim(),
        })
      }
      if (b.email.trim()) lines.push({ type: 'kv', left: 'Correo', right: b.email.trim() })
    }

    const latestPaidISO = items.find((d) => d.paidAtISO)?.paidAtISO

    return {
      badge: isPaid ? 'COMPROBANTE DE PAGO' : 'DETALLE DE COBRO',
      title: payload.personName,
      subtitle: `${items.length} ${items.length === 1 ? 'registro' : 'registros'}`,
      dateLabel: formatReceiptDate(new Date().toISOString()),
      isPaid,
      paidDateLabel: isPaid ? formatReceiptDate(latestPaidISO ?? new Date().toISOString()) : undefined,
      lines,
      filename: slugifyFilename(`${isPaid ? 'pagado' : 'cobro'}-${payload.personName}`),
    }
  }

  if (payload.kind === 'settle-up') {
    const { calculation: calc, isPaid = false } = payload
    const firstName = calc.personName.trim().split(/\s+/)[0] || calc.personName

    if (calc.includedDebtorEntries.length > 0) {
      lines.push({ type: 'section', left: `TE DEBE (${formatCLP(calc.theyOweMe)})` })
      for (const d of calc.includedDebtorEntries) {
        const rem = Math.max(0, d.amount - d.paidAmount)
        lines.push({
          type: 'item',
          left: d.eventName,
          right: formatCLP(rem),
          bold: true,
        })
        lines.push({
          type: 'subitem',
          left: formatReceiptDate(d.dateISO),
        })
      }
      lines.push({ type: 'divider' })
    }

    if (calc.myDebtEntries.length > 0) {
      lines.push({ type: 'section', left: `LE DEBES (${formatCLP(calc.iOweThem)})` })
      for (const m of calc.myDebtEntries) {
        const rem = Math.max(0, m.amount - m.paidAmount)
        lines.push({
          type: 'item',
          left: m.eventName,
          right: formatCLP(rem),
          bold: true,
        })
        lines.push({
          type: 'subitem',
          left: formatReceiptDate(m.dateISO),
        })
      }
      lines.push({ type: 'divider' })
    }

    lines.push({ type: 'kv', left: `${firstName} te debe`, right: formatCLP(calc.theyOweMe) })
    lines.push({ type: 'kv', left: `Tú le debes`, right: `-${formatCLP(calc.iOweThem)}` })

    const totalLabel =
      calc.direction === 'they_pay_me'
        ? `${firstName.toUpperCase()} TE PAGA`
        : calc.direction === 'i_pay_them'
          ? `TÚ LE PAGAS`
          : 'QUEDAN A MANO'

    lines.push({
      type: 'total',
      left: totalLabel,
      right: formatCLP(calc.absNet),
      accent:
        calc.direction === 'they_pay_me' || calc.direction === 'even'
          ? 'success'
          : 'danger',
    })

    if (calc.theyOweMeCuotasExcluded > 0) {
      lines.push({
        type: 'cuotas-total',
        left: 'CUOTAS APARTE',
        right: formatCLP(calc.theyOweMeCuotasExcluded),
      })
    }

    return {
      badge: 'PONERSE AL DÍA',
      title: calc.personName,
      subtitle: 'Cruce entre Deudores y Mis deudas',
      dateLabel: formatReceiptDate(new Date().toISOString()),
      isPaid,
      paidDateLabel: isPaid ? formatReceiptDate(new Date().toISOString()) : undefined,
      lines,
      filename: slugifyFilename(`ponerse-al-dia-${calc.personName}`),
    }
  }

  // payload.kind === 'my-debt' (Deudas que yo pagué / aviso de pago)
  const pendingDebts = payload.debts.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0)
  const items = pendingDebts.length > 0 ? pendingDebts : payload.debts
  const totalAmount = items.reduce(
    (acc, d) => acc + (d.status === 'paid' ? d.amount : Math.max(0, d.amount - d.paidAmount)),
    0
  )
  const latestPaidISO = items.find((d) => d.paidAtISO)?.paidAtISO

  lines.push({ type: 'section', left: 'DETALLE DE PAGO' })
  for (const debt of items) {
    const amt = debt.status === 'paid' ? debt.amount : Math.max(0, debt.amount - debt.paidAmount)
    lines.push({
      type: 'item',
      left: debt.eventName,
      right: formatCLP(amt),
      bold: true,
    })
    lines.push({
      type: 'subitem',
      left:
        debt.status !== 'paid' && debt.paidAmount > 0
          ? `Original ${formatCLP(debt.amount)} · Abono ${formatCLP(debt.paidAmount)}`
          : formatReceiptDate(debt.dateISO),
      right:
        debt.status !== 'paid' && debt.paidAmount > 0 ? formatReceiptDate(debt.dateISO) : undefined,
    })
    if (debt.note && debt.note.trim()) {
      lines.push({ type: 'note', left: `Nota: ${debt.note.trim()}` })
    }
  }

  lines.push({ type: 'divider' })
  lines.push({
    type: 'total',
    left: payload.isPaid ? 'TOTAL PAGADO' : 'TOTAL',
    right: formatCLP(totalAmount),
    accent: payload.isPaid ? 'success' : undefined,
  })

  return {
    badge: payload.isPaid ? 'COMPROBANTE DE PAGO' : 'RESUMEN DE DEUDA',
    title: `Para: ${payload.personName}`,
    subtitle: `${items.length} ${items.length === 1 ? 'deuda' : 'deudas'}`,
    dateLabel: formatReceiptDate(new Date().toISOString()),
    isPaid: payload.isPaid,
    paidDateLabel: payload.isPaid
      ? formatReceiptDate(latestPaidISO ?? new Date().toISOString())
      : undefined,
    lines,
    filename: slugifyFilename(`pago-${payload.personName}`),
  }
}

// ============================================================================
// Pure HTML5 Canvas Thermal Receipt Renderer (2x Retina PNG)
// ============================================================================

const SANS = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif'
const MONO = '"SF Mono", ui-monospace, Menlo, Monaco, Consolas, monospace'

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const result: string[] = []
  let current = words[0]

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate
    } else {
      result.push(current)
      current = words[i]
    }
  }
  result.push(current)
  return result
}

function drawCowBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.save()
  // Teal rounded squircle badge
  ctx.fillStyle = '#0F766E'
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.fill()

  // Cute minimal white cow silhouette
  const s = radius / 24
  ctx.translate(cx, cy)

  // Ears
  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.ellipse(-11.5 * s, -5 * s, 4.5 * s, 2.5 * s, -0.35, 0, Math.PI * 2)
  ctx.ellipse(11.5 * s, -5 * s, 4.5 * s, 2.5 * s, 0.35, 0, Math.PI * 2)
  ctx.fill()

  // Horns
  ctx.fillStyle = '#FDE68A'
  ctx.beginPath()
  ctx.ellipse(-7 * s, -11.5 * s, 2.2 * s, 4 * s, -0.35, 0, Math.PI * 2)
  ctx.ellipse(7 * s, -11.5 * s, 2.2 * s, 4 * s, 0.35, 0, Math.PI * 2)
  ctx.fill()

  // Head
  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.ellipse(0, -1 * s, 10.5 * s, 10 * s, 0, 0, Math.PI * 2)
  ctx.fill()

  // Cow spot
  ctx.fillStyle = '#1E293B'
  ctx.beginPath()
  ctx.ellipse(-5.2 * s, -6 * s, 3.6 * s, 3.2 * s, -0.3, 0, Math.PI * 2)
  ctx.fill()

  // Snout
  ctx.fillStyle = '#FBCFE8'
  ctx.beginPath()
  ctx.ellipse(0, 5.2 * s, 8 * s, 5 * s, 0, 0, Math.PI * 2)
  ctx.fill()

  // Eyes
  ctx.fillStyle = '#111827'
  ctx.beginPath()
  ctx.arc(-4 * s, -2.5 * s, 1.45 * s, 0, Math.PI * 2)
  ctx.arc(4 * s, -2.5 * s, 1.45 * s, 0, Math.PI * 2)
  ctx.fill()

  // Nostrils
  ctx.fillStyle = '#9D174D'
  ctx.beginPath()
  ctx.arc(-2.6 * s, 4.8 * s, 1.1 * s, 0, Math.PI * 2)
  ctx.arc(2.6 * s, 4.8 * s, 1.1 * s, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}

function drawJaggedPaperPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  toothWidth = 14,
  toothHeight = 7
) {
  const teeth = Math.max(8, Math.round(w / toothWidth))
  const step = w / teeth

  ctx.beginPath()
  ctx.moveTo(x, y + toothHeight)

  // Top zigzag edge
  for (let i = 0; i < teeth; i++) {
    const xMid = x + i * step + step / 2
    const xEnd = x + (i + 1) * step
    ctx.lineTo(xMid, y)
    ctx.lineTo(xEnd, y + toothHeight)
  }

  // Right edge
  ctx.lineTo(x + w, y + h - toothHeight)

  // Bottom zigzag edge (right to left)
  for (let i = teeth - 1; i >= 0; i--) {
    const xMid = x + i * step + step / 2
    const xStart = x + i * step
    ctx.lineTo(xMid, y + h)
    ctx.lineTo(xStart, y + h - toothHeight)
  }

  ctx.closePath()
}

function drawPaidStamp(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  paidDateLabel?: string
) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate((-7 * Math.PI) / 180)

  const boxW = 196
  const boxH = paidDateLabel ? 62 : 48
  const bx = -boxW / 2
  const by = -boxH / 2

  // Subtle translucent emerald fill
  ctx.fillStyle = 'rgba(21, 128, 61, 0.08)'
  ctx.beginPath()
  ctx.roundRect(bx, by, boxW, boxH, 10)
  ctx.fill()

  // Outer stamp frame
  ctx.strokeStyle = '#15803D'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.roundRect(bx, by, boxW, boxH, 10)
  ctx.stroke()

  // Inner thin frame
  ctx.lineWidth = 1.1
  ctx.strokeStyle = 'rgba(21, 128, 61, 0.55)'
  ctx.beginPath()
  ctx.roundRect(bx + 5, by + 5, boxW - 10, boxH - 10, 6)
  ctx.stroke()

  // Stamp text
  ctx.fillStyle = '#15803D'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `800 22px ${MONO}`
  ctx.fillText('✓ PAGADO', 0, paidDateLabel ? -7 : 1)

  if (paidDateLabel) {
    ctx.font = `700 11px ${MONO}`
    ctx.fillStyle = 'rgba(21, 128, 61, 0.85)'
    ctx.fillText(paidDateLabel.toUpperCase(), 0, 15)
  }

  ctx.restore()
}

function drawBarcode(ctx: CanvasRenderingContext2D, cx: number, y: number, seedText: string) {
  const widths = [2, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 3, 1, 1, 2, 1, 3, 1, 2, 2, 1, 3, 1, 2, 1, 2, 1, 3, 1, 2]
  let hash = 0
  for (let i = 0; i < seedText.length; i++) {
    hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0
  }

  const barH = 26
  const pattern: number[] = []
  let totalW = 0
  for (let i = 0; i < widths.length; i++) {
    const w = widths[(i + (hash % widths.length)) % widths.length]
    pattern.push(w)
    totalW += w * 2
  }

  let cursor = cx - totalW / 2
  ctx.fillStyle = '#1E293B'
  for (let i = 0; i < pattern.length; i++) {
    const w = pattern[i] * 2
    if (i % 2 === 0) {
      ctx.fillRect(cursor, y, w, barH)
    }
    cursor += w
  }
}

function accentColor(accent?: ReceiptLine['accent']): string {
  switch (accent) {
    case 'teal':
      return '#0F766E'
    case 'cuotas':
      return '#1D5FA3'
    case 'success':
      return '#15803D'
    case 'danger':
      return '#C53030'
    case 'muted':
      return '#64748B'
    default:
      return '#111827'
  }
}

export async function generateReceiptImage(
  payload: ReceiptSharePayload
): Promise<GeneratedReceiptImage> {
  const doc = buildReceiptDocument(payload)

  const scale = 2
  const outerPadX = 24
  const outerPadY = 24
  const paperW = 360
  const padX = 22
  const innerW = paperW - padX * 2
  const canvasW = paperW + outerPadX * 2

  // First pass: measure exact height cleanly using a scratch canvas
  const scratch = document.createElement('canvas')
  const mctx = scratch.getContext('2d')!

  const measuredRows: Array<{
    line: ReceiptLine
    wrappedLeft: string[]
    height: number
  }> = []

  let bodyHeight = 0
  for (const line of doc.lines) {
    if (line.type === 'divider') {
      measuredRows.push({ line, wrappedLeft: [], height: 22 })
      bodyHeight += 22
      continue
    }
    if (line.type === 'spacer') {
      measuredRows.push({ line, wrappedLeft: [], height: 10 })
      bodyHeight += 10
      continue
    }
    if (line.type === 'section') {
      measuredRows.push({ line, wrappedLeft: [line.left ?? ''], height: 24 })
      bodyHeight += 24
      continue
    }
    if (line.type === 'total') {
      measuredRows.push({ line, wrappedLeft: [line.left ?? ''], height: 34 })
      bodyHeight += 34
      continue
    }
    if (line.type === 'cuotas-total') {
      measuredRows.push({ line, wrappedLeft: [line.left ?? ''], height: 24 })
      bodyHeight += 24
      continue
    }

    const fontSize = line.type === 'item' || line.type === 'transfer' ? 13 : 11.5
    const fontWeight = line.bold || line.type === 'transfer' ? 700 : 500
    mctx.font = `${fontWeight} ${fontSize}px ${SANS}`

    let rightW = 0
    if (line.right) {
      mctx.font = `700 ${fontSize}px ${MONO}`
      rightW = mctx.measureText(line.right).width + 12
    }

    mctx.font = `${fontWeight} ${fontSize}px ${SANS}`
    const availW = Math.max(110, innerW - rightW - (line.type === 'subitem' || line.type === 'note' ? 10 : 0))
    const wrapped = wrapText(mctx, line.left ?? '', availW)
    const lineStep = line.type === 'item' || line.type === 'transfer' ? 17 : 15
    const rowH = wrapped.length * lineStep + (line.type === 'item' ? 5 : 4)
    measuredRows.push({ line, wrappedLeft: wrapped, height: rowH })
    bodyHeight += rowH
  }

  // Title wrapping measurement (matches exact y increments: 26 + 42 + 19 + 20 + 28 + title + 22 + 14 = 171)
  mctx.font = `800 18px ${SANS}`
  const wrappedTitle = wrapText(mctx, doc.title, innerW)
  const headerHeight = 171 + wrappedTitle.length * 22
  const stampHeight = doc.isPaid ? 76 : 0
  const footerHeight = 90
  const paperH = headerHeight + bodyHeight + stampHeight + footerHeight
  const canvasH = paperH + outerPadY * 2

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(canvasW * scale)
  canvas.height = Math.round(canvasH * scale)

  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)

  // Warm studio backdrop
  ctx.fillStyle = '#ECECE7'
  ctx.fillRect(0, 0, canvasW, canvasH)

  // Soft paper drop shadow
  ctx.save()
  ctx.shadowColor = 'rgba(17, 24, 39, 0.14)'
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 8
  ctx.fillStyle = '#FFFFFF'
  drawJaggedPaperPath(ctx, outerPadX, outerPadY, paperW, paperH)
  ctx.fill()
  ctx.restore()

  // Subtle paper border
  ctx.strokeStyle = 'rgba(17, 24, 39, 0.06)'
  ctx.lineWidth = 1
  drawJaggedPaperPath(ctx, outerPadX, outerPadY, paperW, paperH)
  ctx.stroke()

  const leftX = outerPadX + padX
  const rightX = outerPadX + paperW - padX
  const centerX = outerPadX + paperW / 2
  let y = outerPadY + 26

  // Brand emblem + name
  drawCowBadge(ctx, centerX, y + 14, 18)
  y += 42

  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#111827'
  ctx.font = `800 16px ${SANS}`
  ctx.fillText('VaquitaApp', centerX, y)
  y += 19

  ctx.fillStyle = '#64748B'
  ctx.font = `500 10.5px ${SANS}`
  ctx.fillText('Cuentas claras conservan la... ¿?', centerX, y)
  y += 20

  // Receipt type badge pill
  ctx.font = `700 10px ${MONO}`
  const badgeW = ctx.measureText(doc.badge).width + 18
  ctx.fillStyle = doc.isPaid ? 'rgba(21, 128, 61, 0.12)' : 'rgba(15, 118, 110, 0.11)'
  ctx.beginPath()
  ctx.roundRect(centerX - badgeW / 2, y, badgeW, 20, 999)
  ctx.fill()
  ctx.fillStyle = doc.isPaid ? '#15803D' : '#0F766E'
  ctx.textBaseline = 'middle'
  ctx.fillText(doc.badge, centerX, y + 10.5)
  y += 28

  // Title
  ctx.fillStyle = '#111827'
  ctx.font = `800 18px ${SANS}`
  ctx.textBaseline = 'top'
  for (const tLine of wrappedTitle) {
    ctx.fillText(tLine, centerX, y)
    y += 22
  }

  // Subtitle + date
  ctx.fillStyle = '#64748B'
  ctx.font = `500 11.5px ${MONO}`
  const metaText = [doc.subtitle, doc.dateLabel].filter(Boolean).join(' · ')
  ctx.fillText(metaText, centerX, y + 2)
  y += 22

  // Top perforated divider
  ctx.save()
  ctx.strokeStyle = 'rgba(17, 24, 39, 0.16)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(leftX, y)
  ctx.lineTo(rightX, y)
  ctx.stroke()
  ctx.restore()
  y += 14

  // Body lines
  for (const row of measuredRows) {
    const { line, wrappedLeft, height } = row

    if (line.type === 'divider') {
      ctx.save()
      ctx.strokeStyle = 'rgba(17, 24, 39, 0.16)'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(leftX, y + height / 2)
      ctx.lineTo(rightX, y + height / 2)
      ctx.stroke()
      ctx.restore()
      y += height
      continue
    }

    if (line.type === 'spacer') {
      y += height
      continue
    }

    if (line.type === 'section') {
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillStyle = '#64748B'
      ctx.font = `700 10px ${MONO}`
      ctx.fillText(line.left ?? '', leftX, y + 4)
      y += height
      continue
    }

    if (line.type === 'total') {
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.fillStyle = '#111827'
      ctx.font = `800 13.5px ${MONO}`
      ctx.fillText(line.left ?? '', leftX, y + height / 2)

      ctx.textAlign = 'right'
      ctx.fillStyle = line.accent ? accentColor(line.accent) : '#111827'
      ctx.font = `800 19px ${MONO}`
      ctx.fillText(line.right ?? '', rightX, y + height / 2)
      y += height
      continue
    }

    if (line.type === 'cuotas-total') {
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.fillStyle = '#1D5FA3'
      ctx.font = `700 11.5px ${MONO}`
      ctx.fillText(line.left ?? '', leftX, y + height / 2)

      ctx.textAlign = 'right'
      ctx.font = `800 13.5px ${MONO}`
      ctx.fillText(line.right ?? '', rightX, y + height / 2)
      y += height
      continue
    }

    const isSub = line.type === 'subitem' || line.type === 'note'
    const fontSize = line.type === 'item' || line.type === 'transfer' ? 13 : 11.5
    const fontWeight = line.bold || line.type === 'transfer' ? 700 : 500
    const lineStep = line.type === 'item' || line.type === 'transfer' ? 17 : 15
    const indent = isSub ? 10 : 0

    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = isSub
      ? line.accent
        ? accentColor(line.accent)
        : '#64748B'
      : '#111827'
    ctx.font = `${fontWeight} ${fontSize}px ${SANS}`

    wrappedLeft.forEach((txt, i) => {
      ctx.fillText(txt, leftX + indent, y + i * lineStep)
    })

    if (line.right) {
      ctx.textAlign = 'right'
      ctx.fillStyle = line.accent
        ? accentColor(line.accent)
        : isSub
          ? '#64748B'
          : '#111827'
      ctx.font = `${line.type === 'item' || line.type === 'transfer' ? 700 : 600} ${fontSize}px ${MONO}`
      ctx.fillText(line.right, rightX, y)
    }

    y += height
  }

  // Prominent PAGADO stamp when this debt was paid
  if (doc.isPaid) {
    drawPaidStamp(ctx, centerX, y + 38, doc.paidDateLabel)
    y += stampHeight
  }

  // Bottom divider + barcode footer
  ctx.save()
  ctx.strokeStyle = 'rgba(17, 24, 39, 0.14)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(leftX, y + 8)
  ctx.lineTo(rightX, y + 8)
  ctx.stroke()
  ctx.restore()

  drawBarcode(ctx, centerX, y + 20, `${doc.title}-${doc.dateLabel}`)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillStyle = '#94A3B8'
  ctx.font = `600 9.5px ${MONO}`
  ctx.fillText('GENERADO CON VAQUITAAPP · CLP', centerX, y + 52)

  const dataUrl = canvas.toDataURL('image/png')
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b)
      else reject(new Error('No se pudo generar la imagen de la boleta'))
    }, 'image/png')
  })

  const file = new File([blob], doc.filename, { type: 'image/png' })
  return { blob, file, dataUrl, filename: doc.filename }
}
