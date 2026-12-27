import { createId } from '../services/storage'
import type { ReceiptItem } from '../types/models'

export interface ParsedReceiptResult {
  items: ReceiptItem[]
  detectedTipPercent: number | null
  detectedTotal: number | null
  rawText: string
}

const IGNORED_LINE_PATTERNS: RegExp[] = [
  /\br\.?\s*u\.?\s*t\.?\b/i,
  /\bboleta\b/i,
  /\bfactura\b/i,
  /\belectr[oó]nica\b/i,
  /\bs\.?\s*i\.?\s*i\.?\b/i,
  /\bfolio\b/i,
  /\bfecha\b/i,
  /\bhora\b/i,
  /\bmesa\b/i,
  /\bgarz[oó]n\b/i,
  /\bmesero\b/i,
  /\batendido\b/i,
  /\bcajero\b/i,
  /\bcaja\b/i,
  /\bsub\s*-?\s*total\b/i,
  /\bneto\b/i,
  /\bi\.?\s*v\.?\s*a\.?\b/i,
  /\bexento\b/i,
  /\bafecto\b/i,
  /\bvuelto\b/i,
  /\befectivo\b/i,
  /\btarjeta\b/i,
  /\bd[eé]bito\b/i,
  /\bcr[eé]dito\b/i,
  /\btransbank\b/i,
  /\bredcompra\b/i,
  /\bwebpay\b/i,
  /\btransferencia\b/i,
  /\bgracias\b/i,
  /\bvuelva\s+pronto\b/i,
  /\bdirecci[oó]n\b/i,
  /\bfono\b/i,
  /\btel[eé]fono\b/i,
  /\bsucursal\b/i,
  /\bcomuna\b/i,
  /\btimbre\b/i,
  /\bresoluci[oó]n\b/i,
  /\bcomprobante\b/i,
  /\bautorizaci[oó]n\b/i,
  /\boperaci[oó]n\b/i,
  /\bc[oó]digo\b/i,
  /\bwww\./i,
  /\bhttps?:\/\//i,
  /\bdescuento\b/i,
  /\bmedio\s+de\s+pago\b/i,
  /\bforma\s+de\s+pago\b/i,
  /\bcant\b.*\bdesc/i,
  /\bproducto\b.*\bprecio\b/i,
]

const TOTAL_LINE_PATTERN = /\b(total\s+a\s+pagar|total\s+general|total\s+boleta|total\s+cuenta|total\s+con\s+propina|total)\b/i
const TIP_LINE_PATTERN = /\b(propina|sugerida|servicio\s+10%|10%\s+sugerid)/i

/**
 * Extracts a Chilean Peso price token from the end of a receipt line.
 * Handles formats like "9.800", "$14.900", "6,500", "4500", "$ 12.990.-"
 */
function parsePriceToken(raw: string): number | null {
  let cleaned = raw
    .trim()
    .replace(/\.-\s*$/, '')
    .replace(/^[$S]\s*/i, '')
    .replace(/[Oo]/g, '0')
    .replace(/\s+/g, '')

  // Reject things that look like dates, times, or phone numbers
  if (/[/:]/.test(cleaned)) return null

  // Chilean format uses "." or "," as thousands separator (3 digits after separator)
  if (/^\d{1,3}([.,]\d{3})+$/.test(cleaned)) {
    const val = Number.parseInt(cleaned.replace(/[.,]/g, ''), 10)
    return val >= 100 && val <= 5000000 ? val : null
  }

  // Plain integer CLP (e.g. "4500", "12900")
  if (/^\d{3,7}$/.test(cleaned)) {
    const val = Number.parseInt(cleaned, 10)
    return val >= 100 && val <= 5000000 ? val : null
  }

  return null
}

function cleanItemName(rawName: string): string {
  const collapsed = rawName
    .replace(/[|_*~`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-•·.]+\s*/, '')
    .replace(/[-•·.:\s]+$/, '')
    .trim()

  if (!collapsed) return ''

  // Keep original mixed case if already nice; convert ALL CAPS to readable sentence case
  const isMostlyUpper = collapsed === collapsed.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(collapsed)
  if (!isMostlyUpper) return collapsed

  return collapsed
    .toLowerCase()
    .replace(/(^|\s)([a-záéíóúñ])/g, (match) => match.toUpperCase())
}

/**
 * Parses raw OCR text from a Chilean restaurant/bar/store receipt into editable items.
 */
export function parseChileanReceiptText(rawText: string): ParsedReceiptResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 3)

  const items: ReceiptItem[] = []
  let detectedTipPercent: number | null = null
  let detectedTotal: number | null = null

  // Regex for price at end of line
  const trailingPriceRegex = /([$S]?\s*\d{1,3}(?:[.,]\d{3})+|\$?\s*\d{3,7})\s*(?:\.-)?$/i

  // Pattern for a quantity/multiplier line like "2 x 4.900   9.800"
  const qtyCalcLineRegex = /^(\d{1,2})\s*[xX*]\s*\$?\s*[\d.,]+\s+([$S]?\s*[\d.,]+)\s*$/

  let pendingNameLine: string | null = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Detect tip line
    if (TIP_LINE_PATTERN.test(line)) {
      const pctMatch = line.match(/(\d{1,2})\s*%/)
      detectedTipPercent = pctMatch ? Number.parseInt(pctMatch[1], 10) : 10
      pendingNameLine = null
      continue
    }

    // Detect grand total line
    if (TOTAL_LINE_PATTERN.test(line) && !/sub\s*-?\s*total/i.test(line)) {
      const match = line.match(trailingPriceRegex)
      if (match) {
        const parsed = parsePriceToken(match[1])
        if (parsed !== null) {
          detectedTotal = Math.max(detectedTotal ?? 0, parsed)
        }
      }
      pendingNameLine = null
      continue
    }

    // Skip noise/header/footer lines
    if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(line))) {
      pendingNameLine = null
      continue
    }

    // Skip dates like 26/12/2026 or RUT-like lines like 76.123.456-7
    if (/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(line) || /\d{1,2}\.\d{3}\.\d{3}-[\dkK]/.test(line)) {
      pendingNameLine = null
      continue
    }

    // Handle 2-line receipt item (name on previous line, "2 x 4.500   9.000" on current line)
    const qtyCalcMatch = line.match(qtyCalcLineRegex)
    if (qtyCalcMatch && pendingNameLine) {
      const qty = qtyCalcMatch[1]
      const price = parsePriceToken(qtyCalcMatch[2])
      if (price !== null) {
        const prefix = Number(qty) > 1 ? `${qty}x ` : ''
        items.push({
          id: createId('item'),
          name: `${prefix}${cleanItemName(pendingNameLine)}`,
          amount: price,
          assignedPersonIds: [],
        })
      }
      pendingNameLine = null
      continue
    }

    const priceMatch = line.match(trailingPriceRegex)
    if (!priceMatch) {
      // Could be a product name whose price is on the next line
      if (/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{3,}/.test(line) && !/^\d+$/.test(line)) {
        pendingNameLine = line
      } else {
        pendingNameLine = null
      }
      continue
    }

    const amount = parsePriceToken(priceMatch[1])
    if (amount === null) {
      pendingNameLine = null
      continue
    }

    let namePart = line.slice(0, priceMatch.index).trim()

    // Sometimes receipts list unit price then line total: "2 SCHOP 4.900 9.800"
    const secondPriceMatch = namePart.match(trailingPriceRegex)
    if (secondPriceMatch && parsePriceToken(secondPriceMatch[1]) !== null) {
      namePart = namePart.slice(0, secondPriceMatch.index).trim()
    }

    // Normalize leading quantity like "2 SCHOP" or "2x SCHOP" -> "2x Schop"
    const leadingQtyMatch = namePart.match(/^(\d{1,2})\s*[xX*]?\s+(.+)$/)
    let displayName = ''
    if (leadingQtyMatch) {
      const qtyNum = Number.parseInt(leadingQtyMatch[1], 10)
      const cleaned = cleanItemName(leadingQtyMatch[2])
      displayName = qtyNum > 1 ? `${qtyNum}x ${cleaned}` : cleaned
    } else {
      displayName = cleanItemName(namePart)
    }

    // Must contain at least 2 letters to be a real product
    if (displayName.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '').length < 2) {
      pendingNameLine = null
      continue
    }

    items.push({
      id: createId('item'),
      name: displayName,
      amount,
      assignedPersonIds: [],
    })
    pendingNameLine = null
  }

  return {
    items,
    detectedTipPercent,
    detectedTotal,
    rawText,
  }
}

export function createSampleChileanReceipt(): {
  eventName: string
  items: ReceiptItem[]
  tipPercent: number
} {
  return {
    eventName: 'Bar & Restaurant',
    tipPercent: 10,
    items: [
      { id: createId('item'), name: 'Papas bravas (compartir)', amount: 7900, assignedPersonIds: [] },
      { id: createId('item'), name: 'Chorrillana clásica', amount: 15900, assignedPersonIds: [] },
      { id: createId('item'), name: 'Pisco sour catedral', amount: 6500, assignedPersonIds: [] },
      { id: createId('item'), name: 'Schop Kross 500cc', amount: 5400, assignedPersonIds: [] },
      { id: createId('item'), name: 'Limonada menta jengibre', amount: 4200, assignedPersonIds: [] },
      { id: createId('item'), name: 'Tarta de tres leches', amount: 5200, assignedPersonIds: [] },
    ],
  }
}
