import { normalizeName } from '../services/storage'
import type { DebtorEntry, MyDebtEntry } from '../types/models'
import { formatCLP } from './currency'
import { isInstallmentDebt } from './installments'

export interface SettleUpPersonProfile {
  /** Normalized canonical name key */
  normName: string
  /** Best display name for this person */
  displayName: string
  colorIndex: number
  /** Pending regular debts they owe me (Deudores) */
  theyOweMeRegular: number
  /** Pending cuotas debts they owe me (Deudores) */
  theyOweMeCuotas: number
  /** Pending debts I owe them (Mis deudas) */
  iOweThem: number
  /** True when the person has pending balances on BOTH sides */
  hasBothSides: boolean
  debtorEntries: DebtorEntry[]
  myDebtEntries: MyDebtEntry[]
}

export type SettleUpDirection = 'they_pay_me' | 'i_pay_them' | 'even' | 'none'

export interface SettleUpCalculation {
  personName: string
  colorIndex: number
  theyOweMe: number
  theyOweMeCuotasExcluded: number
  iOweThem: number
  /** theyOweMe - iOweThem (> 0: they pay me, < 0: I pay them, 0: even) */
  net: number
  absNet: number
  direction: SettleUpDirection
  includedDebtorEntries: DebtorEntry[]
  excludedCuotasEntries: DebtorEntry[]
  myDebtEntries: MyDebtEntry[]
}

/**
 * Builds a unified directory of all people with pending balances across Deudores and Mis deudas,
 * grouping by normalized name so the same person appearing in both lists is automatically matched.
 */
export function buildSettleUpDirectory(
  debtors: DebtorEntry[],
  myDebts: MyDebtEntry[]
): SettleUpPersonProfile[] {
  const map = new Map<string, SettleUpPersonProfile>()

  const pendingDebtors = debtors.filter(
    (d) => d.status !== 'paid' && Math.max(0, d.amount - d.paidAmount) > 0
  )
  const pendingMyDebts = myDebts.filter(
    (d) => d.status !== 'paid' && Math.max(0, d.amount - d.paidAmount) > 0
  )

  for (const d of pendingDebtors) {
    const norm = normalizeName(d.personName)
    if (!norm) continue
    const rem = Math.max(0, d.amount - d.paidAmount)
    const isCuota = isInstallmentDebt(d)
    const existing = map.get(norm)
    if (!existing) {
      map.set(norm, {
        normName: norm,
        displayName: d.personName.trim(),
        colorIndex: d.colorIndex,
        theyOweMeRegular: isCuota ? 0 : rem,
        theyOweMeCuotas: isCuota ? rem : 0,
        iOweThem: 0,
        hasBothSides: false,
        debtorEntries: [d],
        myDebtEntries: [],
      })
    } else {
      if (isCuota) existing.theyOweMeCuotas += rem
      else existing.theyOweMeRegular += rem
      existing.debtorEntries.push(d)
      if (d.personName.trim().length > existing.displayName.length) {
        existing.displayName = d.personName.trim()
      }
    }
  }

  for (const m of pendingMyDebts) {
    const norm = normalizeName(m.personName)
    if (!norm) continue
    const rem = Math.max(0, m.amount - m.paidAmount)
    const existing = map.get(norm)
    if (!existing) {
      map.set(norm, {
        normName: norm,
        displayName: m.personName.trim(),
        colorIndex: m.colorIndex,
        theyOweMeRegular: 0,
        theyOweMeCuotas: 0,
        iOweThem: rem,
        hasBothSides: false,
        debtorEntries: [],
        myDebtEntries: [m],
      })
    } else {
      existing.iOweThem += rem
      existing.myDebtEntries.push(m)
      if (m.personName.trim().length > existing.displayName.length) {
        existing.displayName = m.personName.trim()
      }
    }
  }

  const list = Array.from(map.values()).map((p) => ({
    ...p,
    hasBothSides: (p.theyOweMeRegular > 0 || p.theyOweMeCuotas > 0) && p.iOweThem > 0,
  }))

  // Sort: people with crossed debts on BOTH sides first, then highest total volume
  list.sort((a, b) => {
    if (a.hasBothSides !== b.hasBothSides) return a.hasBothSides ? -1 : 1
    const volA = a.theyOweMeRegular + a.theyOweMeCuotas + a.iOweThem
    const volB = b.theyOweMeRegular + b.theyOweMeCuotas + b.iOweThem
    if (volB !== volA) return volB - volA
    return a.displayName.localeCompare(b.displayName, 'es-CL')
  })

  return list
}

/**
 * Matches a user-typed name query against the unified directory.
 * Returns an exact match if unambiguous, or candidate matches if partial/multiple.
 */
export function matchSettleUpProfiles(
  directory: SettleUpPersonProfile[],
  rawQuery: string
): { exact: SettleUpPersonProfile | null; candidates: SettleUpPersonProfile[] } {
  const q = normalizeName(rawQuery)
  if (!q) return { exact: null, candidates: directory }

  const exact = directory.find((p) => p.normName === q) ?? null
  if (exact) return { exact, candidates: [exact] }

  const qFirst = q.split(' ')[0]
  const candidates = directory.filter((p) => {
    const pFirst = p.normName.split(' ')[0]
    return (
      p.normName.includes(q) ||
      q.includes(p.normName) ||
      (qFirst.length >= 2 && pFirst.startsWith(qFirst))
    )
  })

  if (candidates.length === 1) {
    return { exact: candidates[0], candidates }
  }

  return { exact: null, candidates }
}

/**
 * Calculates the net cross-balance between what a person owes me (Deudores)
 * and what I owe them (Mis deudas).
 */
export function calculateSettleUp(
  profile: SettleUpPersonProfile,
  includeCuotas = false
): SettleUpCalculation {
  const includedDebtorEntries: DebtorEntry[] = []
  const excludedCuotasEntries: DebtorEntry[] = []

  for (const d of profile.debtorEntries) {
    if (isInstallmentDebt(d) && !includeCuotas) {
      excludedCuotasEntries.push(d)
    } else {
      includedDebtorEntries.push(d)
    }
  }

  const theyOweMe = includedDebtorEntries.reduce(
    (acc, d) => acc + Math.max(0, d.amount - d.paidAmount),
    0
  )
  const theyOweMeCuotasExcluded = excludedCuotasEntries.reduce(
    (acc, d) => acc + Math.max(0, d.amount - d.paidAmount),
    0
  )
  const iOweThem = profile.myDebtEntries.reduce(
    (acc, m) => acc + Math.max(0, m.amount - m.paidAmount),
    0
  )

  const net = theyOweMe - iOweThem
  const absNet = Math.abs(net)

  let direction: SettleUpDirection
  if (theyOweMe === 0 && iOweThem === 0) {
    direction = 'none'
  } else if (net > 0) {
    direction = 'they_pay_me'
  } else if (net < 0) {
    direction = 'i_pay_them'
  } else {
    direction = 'even'
  }

  return {
    personName: profile.displayName,
    colorIndex: profile.colorIndex,
    theyOweMe,
    theyOweMeCuotasExcluded,
    iOweThem,
    net,
    absNet,
    direction,
    includedDebtorEntries,
    excludedCuotasEntries,
    myDebtEntries: profile.myDebtEntries,
  }
}

/**
 * Formats a clean WhatsApp summary message for a "Ponerse al día" cross-settlement.
 */
export function buildSettleUpWhatsAppMessage(calc: SettleUpCalculation): string {
  const firstName = calc.personName.trim().split(/\s+/)[0] || calc.personName
  const lines: string[] = []
  lines.push(`Hola ${firstName} 👋`)
  lines.push('Hice el cruce de cuentas en *VaquitaApp* para ponernos al día:')
  lines.push('')

  if (calc.includedDebtorEntries.length > 0) {
    lines.push(`📥 *Me debes (${formatCLP(calc.theyOweMe)}):*`)
    for (const d of calc.includedDebtorEntries) {
      const rem = Math.max(0, d.amount - d.paidAmount)
      lines.push(`• ${d.eventName}: ${formatCLP(rem)}`)
    }
    lines.push('')
  }

  if (calc.myDebtEntries.length > 0) {
    lines.push(`📤 *Te debo (${formatCLP(calc.iOweThem)}):*`)
    for (const m of calc.myDebtEntries) {
      const rem = Math.max(0, m.amount - m.paidAmount)
      lines.push(`• ${m.eventName}: ${formatCLP(rem)}`)
    }
    lines.push('')
  }

  lines.push('──────────────')
  if (calc.direction === 'they_pay_me') {
    lines.push(`*Resultado: me debes transferir ${formatCLP(calc.absNet)}*`)
  } else if (calc.direction === 'i_pay_them') {
    lines.push(`*Resultado: te debo transferir ${formatCLP(calc.absNet)}*`)
  } else if (calc.direction === 'even') {
    lines.push('*Resultado: ¡quedamos a mano ($0)!* 🤝')
  }

  if (calc.theyOweMeCuotasExcluded > 0) {
    lines.push(`_(No incluye ${formatCLP(calc.theyOweMeCuotasExcluded)} en cuotas aparte)_`)
  }

  return lines.join('\n').trim()
}
