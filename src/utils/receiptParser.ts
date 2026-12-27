import { createId } from '../services/storage'
import type { ReceiptItem } from '../types/models'

export interface ParsedReceiptResult {
  items: ReceiptItem[]
  detectedTipPercent: number | null
  detectedSubtotal: number | null
  detectedTotal: number | null
  detectedDiscountTotal: number
  rawText: string
}

/**
 * Unmistakable document-header metadata lines (strictly avoids food/product words).
 */
const STRICT_HEADER_ANCHORS: RegExp[] = [
  /\br\.?\s*u\.?\s*t\.?\b/i,
  /\d{1,2}\.\d{3}\.\d{3}\s*-\s*[\dkK]/,
  /\bboleta\s*(electr[oó]nica|de\s+venta|n[°ºo]|#|\d)/i,
  /\bfactura\s*(electr[oó]nica|afecta|exenta)/i,
  /\bpre\s*-?\s*cuenta\b/i,
  /\bs\.?\s*i\.?\s*i\.?\b/i,
  /\bgiro\s*:/i,
  /\bcasa\s+matriz\b/i,
  /\bfolio\s*[:#n°º]?\s*\d/i,
  /\bfecha\s*[:.]?\s*\d/i,
  /\bhora\s*[:.]?\s*\d/i,
  /\bmesa\s*[:#n°º]?\s*\d/i,
  /\bgarz[oó]n\s*:/i,
  /\bmesero\s*:/i,
  /\batendido\s+por\b/i,
  /\bcajero\s*:/i,
  /\bcaja\s*[:#n°º]\s*\d/i,
]

/**
 * Explicit table column headers that immediately precede the product list.
 */
const TABLE_HEADER_PATTERNS: RegExp[] = [
  /\b(cant|ctd|q)\b.*\b(desc|prod|art|det|item|nombre|precio|total|valor)\b/i,
  /\b(descripci[oó]n|producto|art[ií]culo|detalle)\b.*\b(precio|total|valor|monto|importe|p\.?\s*unit)\b/i,
]

/**
 * Store address, local/branch numbers, business legal names, phones, and tax notices.
 * Carefully scoped so food/product names ("Cerveza local", "Queso Osorno", "Jugo caja") are NOT rejected.
 */
const ADDRESS_AND_STORE_PATTERNS: RegExp[] = [
  // Chilean street/address prefixes (requires street prefix followed by text/number)
  /\b(av\.?|avda\.?|avenida|calle|pasaje|pje\.?|paseo|alameda|diagonal|boulevard|blvd\.?|autopista|carretera)\s+[a-záéíóúñ]/i,
  // Store unit / local / floor / office followed by a non-price unit number (never matches formatted "$10.000" / "10.000")
  /(?:^|(?:av\.?|avda\.?|calle|paseo|alameda|mall|plaza|portal|galer[ií]a|edificio|torre|,|-)\s.*)\b(local|loc\.?|sucursal|suc\.?|piso|oficina|of\.?|depto\.?|dpto\.?|m[oó]dulo|nivel|bodega)\s*(n[°ºo]\.?|#)?\s*\d{1,4}\b(?![.,]\d{3})/i,
  /\b(mall|strip\s*center|centro\s+comercial|galer[ií]a\s+comercial)\b/i,
  // Legal entity & business descriptions
  /\b(sp\.?a\.?|ltda\.?|limitada|e\.?i\.?r\.?l\.?|sociedad|inversiones|gastronom[ií]a|importadora|distribuidora|administradora|cencosud|walmart|rendic|supermercados?)\b/i,
  // Explicit address/contact labels
  /\b(direcci[oó]n|comuna|fono|tel[eé]fono|cel\.?|celular|whatsapp|contacto|e-?mail|instagram|facebook|www\.|https?:\/\/)\b/i,
  /\+?56\s*9?\s*\d{4}/,
  /\bres\.?\s*ex\.?\b/i,
  /\bresoluci[oó]n\b/i,
  /\btimbre\b/i,
  /\bverifique\s+documento\b/i,
  /\bdocumento\s+tributario\b/i,
  /\bregi[oó]n\s+metropolitana\b/i,
]

/**
 * Comuna/city-only lines (only ignored when the line has NO currency/thousands-formatted price,
 * or looks like "PROVIDENCIA - SANTIAGO" / "LAS CONDES 1234").
 */
const CITY_COMUNA_PATTERN =
  /\b(santiago|providencia|las\s+condes|[nñ]u[nñ]oa|vitacura|lo\s+barnechea|la\s+reina|pe[nñ]alol[eé]n|macul|san\s+miguel|la\s+florida|puente\s+alto|maip[uú]|estaci[oó]n\s+central|recoleta|independencia|quilicura|huechuraba|conchal[ií]|renca|pudahuel|cerrillos|san\s+bernardo|vi[nñ]a\s+del\s+mar|valpara[ií]so|conc[oó]n|quilpu[eé]|concepci[oó]n|talcahuano|temuco|la\s+serena|coquimbo|antofagasta|iquique|arica|calama|copiap[oó]|rancagua|talca|puerto\s+montt|puerto\s+varas|punta\s+arenas|coyhaique)\b/i

const IGNORED_LINE_PATTERNS: RegExp[] = [
  ...STRICT_HEADER_ANCHORS,
  ...ADDRESS_AND_STORE_PATTERNS,
  /\belectr[oó]nic[ao]\b/i,
  /\b(monto\s+neto|valor\s+neto|total\s+neto|^neto\b)\b/i,
  /\bi\.?\s*v\.?\s*a\.?\b/i,
  /\b(monto\s+exento|total\s+exento|^exento\b)\b/i,
  /\b(monto\s+afecto|total\s+afecto|^afecto\b)\b/i,
  /\bimpuesto\b/i,
  /\bvuelto\b/i,
  /\befectivo\b/i,
  /\btarjeta\b/i,
  /\bd[eé]bito\b/i,
  /\bcr[eé]dito\b/i,
  /\btransbank\b/i,
  /\bredcompra\b/i,
  /\bwebpay\b/i,
  /\bgetnet\b/i,
  /\bsumup\b/i,
  /\bmercado\s*pago\b/i,
  /\btransferencia\b/i,
  /\bvisa\b|\bmastercard\b|\bamex\b/i,
  /\bgracias\b/i,
  /\bvuelva\s+pronto\b/i,
  /\bcomprobante\b/i,
  /\bautorizaci[oó]n\b/i,
  /\boperaci[oó]n\b/i,
  /\bc[oó]d\.?\s*(aut|op|com|term)/i,
  /\bmedio\s+de\s+pago\b|\bforma\s+de\s+pago\b|\bdetalle\s+de\s+pago\b/i,
  /\bcant\b.*\bdesc/i,
  /\bproducto\b.*\bprecio\b/i,
  /\bdescripci[oó]n\b.*\b(total|valor|precio)\b/i,
  /\bpagado\b|\bpor\s+pagar\b/i,
  /\bpersonas?\s*:\s*\d+/i,
  /\bcomensales?\b/i,
  /\bn[°ºo]\s*(boleta|folio|ticket|orden|pedido|mesa|caja|local|suc|op|aut|doc|cuenta)/i,
]

const SUBTOTAL_LINE_PATTERN = /\bsub\s*-?\s*total\b/i
const TOTAL_LINE_PATTERN =
  /\b(total\s+a\s+pagar|total\s+general|total\s+boleta|total\s+cuenta|total\s+con\s+propina|total\s+sin\s+propina|monto\s+total|total\s+venta|total\s+neto|a\s+pagar|^total\b)\b/i
const TIP_LINE_PATTERN = /\b(propina|sugerida|servicio\s+10%|10%\s+sugerid|prop\.?\s*sug)/i
const DISCOUNT_KEYWORD_PATTERN =
  /\b(descuento|dcto\.?|desc\.?|ahorro|promo(ci[oó]n)?|rebaja|bonif\.?|club|puntos|cupon|cup[oó]n|oferta)\b/i

const FOOTER_STOP_PATTERNS: RegExp[] = [
  /\b(monto\s+neto|valor\s+neto|total\s+neto)\b/i,
  /\bi\.?\s*v\.?\s*a\.?\s*(19\s*%)?\b/i,
  /\b(medio\s+de\s+pago|forma\s+de\s+pago|detalle\s+de\s+pago)\b/i,
  /\b(redcompra|transbank|webpay|getnet|efectivo|vuelto)\b/i,
  /\b(timbre\s+electr[oó]nico|verifique\s+documento|res\.?\s*ex\.?)\b/i,
]

/**
 * Parses a positive CLP price token (handles "$12.900", "12 . 900", "4.5OO", "4.500,00", "4.500 T").
 */
function parsePriceToken(raw: string, opts?: { allowBareSmall?: boolean; minAmount?: number }): number | null {
  const minVal = opts?.minAmount ?? 50
  let cleaned = raw
    .trim()
    // Strip trailing tax flags / dash-dot ("T", "A", "E", "*", ".-")
    .replace(/\s*(?:\.-|[*†‡]|\b[TAE]\b)\s*$/i, '')
    .replace(/\.-\s*$/, '')
    // Strip leading currency sign (including OCR misreads $ -> S, §)
    .replace(/^[$§]\s*/, '')
    .replace(/^S(?=\s*\d)/, '')
    .trim()

  // Reject negative values here (handled explicitly by discount parser)
  if (/^-/.test(cleaned) || /-$/.test(cleaned)) return null

  // Reject dates, times, slashes, colons
  if (/[/:]/.test(cleaned)) return null

  // Collapse spaces around separators: "12 . 900" -> "12.900"
  cleaned = cleaned.replace(/\s*([.,])\s*/g, '$1').replace(/\s+/g, '')

  // Fix O/o -> 0 only when token has at least 2 actual digits
  const digitCount = (cleaned.match(/\d/g) ?? []).length
  if (digitCount >= 2) {
    cleaned = cleaned.replace(/[Oo]/g, '0')
  }

  // Strip trailing ",00" or ".00" decimal cents used by some POS software (e.g. "4.500,00" or "4500.00")
  if (/^\d{1,3}(?:\.\d{3})+,00$/.test(cleaned)) {
    cleaned = cleaned.slice(0, -3)
  } else if (/^\d{3,7}[.,]00$/.test(cleaned)) {
    cleaned = cleaned.slice(0, -3)
  }

  // Chilean format with explicit thousands separator: "9.800", "14,900", "1.250.000"
  if (/^\d{1,3}([.,]\d{3})+$/.test(cleaned)) {
    const val = Number.parseInt(cleaned.replace(/[.,]/g, ''), 10)
    return val >= minVal && val <= 5000000 ? val : null
  }

  // Plain integer CLP (e.g., "4500", "12900", "990", "500")
  if (/^\d{2,7}$/.test(cleaned)) {
    const val = Number.parseInt(cleaned, 10)
    if (val < minVal || val > 5000000) return null
    // Bare 4-digit years (1990..2035) without currency/separator are almost never a CLP price
    if (!opts?.allowBareSmall && val >= 1990 && val <= 2035 && !raw.includes('$')) {
      return null
    }
    return val
  }

  return null
}

/**
 * Detects a discount / subtraction line (e.g. "DESC. PRODUCTO -600", "AHORRO -1.000", "DCTO 1.200-", "- $500").
 * Returns the positive CLP discount amount to subtract, or null if not a discount line.
 */
function matchDiscountLine(line: string): { discountAmount: number; isKeywordDiscount: boolean } | null {
  const isKeyword = DISCOUNT_KEYWORD_PATTERN.test(line)

  // Pattern A: Leading minus before price at end of line: "- 1.000", "-$600", "-600", "-1.250 T"
  const leadingNegMatch = line.match(
    /(?:^|\s)[-\u2212\u2013]\s*([$§]?\s*\d{1,3}(?:\s*[.,]\s*[\dOo]{3})+|\$?\s*\d{2,7})\s*(?:\.-|[*]|[TAE])?\s*$/i
  )
  if (leadingNegMatch) {
    const amt = parsePriceToken(leadingNegMatch[1], { allowBareSmall: true, minAmount: 10 })
    if (amt !== null) {
      return { discountAmount: amt, isKeywordDiscount: isKeyword }
    }
  }

  // Pattern B: Trailing minus after price (common on Jumbo/Lider/SII POS): "1.000-", "600 -"
  const trailingNegMatch = line.match(
    /(?:^|\s)([$§]?\s*\d{1,3}(?:\s*[.,]\s*[\dOo]{3})+|\$?\s*\d{2,7})\s*[-\u2212\u2013]\s*([TAE])?\s*$/i
  )
  if (trailingNegMatch) {
    // Exclude ".-" currency terminator (e.g., "4.200.-")!
    if (!/\.\s*-\s*$/.test(line)) {
      const amt = parsePriceToken(trailingNegMatch[1], { allowBareSmall: true, minAmount: 10 })
      if (amt !== null) {
        return { discountAmount: amt, isKeywordDiscount: isKeyword }
      }
    }
  }

  // Pattern C: Explicit discount keyword + positive price (when OCR drops the minus sign):
  // e.g. "DESC. PRODUCTO 600" or "AHORRO CLUB 1.000"
  if (isKeyword) {
    const pm = matchTrailingPrice(line, { minAmount: 10 })
    if (pm) {
      return { discountAmount: pm.amount, isKeywordDiscount: true }
    }
  }

  return null
}

/**
 * Extracts a formatted or plain CLP price from the right end of a line.
 */
function matchTrailingPrice(
  line: string,
  opts?: { minAmount?: number }
): {
  amount: number
  index: number
  hasCurrencyOrSeparator: boolean
  rawMatch: string
} | null {
  const minAmount = opts?.minAmount ?? 100

  // Prefer explicit currency/separator price at end (allowing spaced thousands, O->0 slips, and trailing tax code)
  const formattedRegex =
    /(?:[$§]|(?<=\s)S)?\s*(\d{1,3}(?:\s*[.,]\s*[\dOo]{3})+(?:[.,]00)?)\s*(?:\.-|[*]|[TAE])?\s*$/i
  const fmtMatch = line.match(formattedRegex)
  if (fmtMatch && fmtMatch.index !== undefined) {
    const full = fmtMatch[0]
    const parsed = parsePriceToken(full, { allowBareSmall: true, minAmount })
    if (parsed !== null) {
      return {
        amount: parsed,
        index: fmtMatch.index,
        hasCurrencyOrSeparator: true,
        rawMatch: full,
      }
    }
  }

  // Fallback: plain integer CLP at end (e.g. "$4500", "4500", "12900", "990 T")
  const plainRegex = /(?:^|\s)((?:[$§]\s*)?\d{2,7}(?:[.,]00)?)\s*(?:\.-|[*]|[TAE])?\s*$/i
  const plainMatch = line.match(plainRegex)
  if (plainMatch && plainMatch.index !== undefined) {
    const token = plainMatch[1]
    const hasDollar = /[$§]/.test(token)
    const parsed = parsePriceToken(plainMatch[0], { allowBareSmall: hasDollar, minAmount })
    if (parsed !== null) {
      return {
        amount: parsed,
        index: plainMatch.index,
        hasCurrencyOrSeparator: hasDollar,
        rawMatch: plainMatch[0],
      }
    }
  }

  return null
}

/**
 * Checks whether a trailing bare integer is actually an address/local/reference number
 * (e.g., "PROVIDENCIA 1842", "LOCAL 204", "N° 450", "MESA 102").
 */
function looksLikeNonPriceTrailingNumber(
  nameBeforeNumber: string,
  hasCurrencyOrSeparator: boolean,
  amount: number
): boolean {
  if (hasCurrencyOrSeparator) return false

  const trimmed = nameBeforeNumber.trim()

  // Ends with N°, #, No., Num, Loc, Local, Piso, Of, Depto, Km, etc.
  if (
    /(?:n[°ºo]\.?|#|num\.?|loc\.?|local|piso|of\.?|oficina|depto\.?|dpto\.?|suc\.?|mesa|caja|folio|tel\.?|fono|cel\.?|cod\.?|c[oó]d\.?|aut\.?|op\.?|km\.?|ruta)\s*$/i.test(
      trimmed
    )
  ) {
    return true
  }

  // City/comuna + bare number without currency/separator (e.g. "PROVIDENCIA 1842", "LAS CONDES 9000")
  if (CITY_COMUNA_PATTERN.test(trimmed)) {
    return true
  }

  // Bare 3-4 digit number not ending in 0, 5, or 9 (typical street/local numbers like 1842, 452, 312, 118)
  const lastDigit = amount % 10
  if (amount < 10000 && lastDigit !== 0 && lastDigit !== 5 && lastDigit !== 9) {
    if (!/^\d{1,2}\s*[xX*]?\s+/.test(trimmed)) {
      return true
    }
  }

  return false
}

function cleanItemName(rawName: string): string {
  const collapsed = rawName
    // Strip leading barcode / SKU codes (5+ digits)
    .replace(/^\d{5,14}\s+/, '')
    // Strip trailing multiplier fragments left over like "2 x 4.500" or "2 x"
    .replace(/\b\d{1,2}(?:[.,]\d{1,3})?\s*[xX*]\s*[$§]?\s*[\d.,]*\s*$/, '')
    // Strip trailing unit abbreviations when dangling ("UN", "UND", "C/U")
    .replace(/\s+\b(?:UN|UND|C\/U)\b\s*$/i, '')
    .replace(/[|_*~`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-•·.:#]+\s*/, '')
    .replace(/[-•·.:\s$§]+$/, '')
    .trim()

  if (!collapsed) return ''

  const isMostlyUpper = collapsed === collapsed.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(collapsed)
  if (!isMostlyUpper) return collapsed

  return collapsed
    .toLowerCase()
    .replace(/(^|\s)([a-záéíóúñ])/g, (match) => match.toUpperCase())
}

/**
 * Distributes a general receipt-level discount proportionally across all items
 * using largest-remainder integer CLP rounding so item totals still sum exactly.
 */
function applyProportionalDiscount(items: ReceiptItem[], discountAmount: number): void {
  const sum = items.reduce((acc, it) => acc + it.amount, 0)
  if (sum <= 0 || discountAmount <= 0 || discountAmount >= sum) return

  const shares = items.map((it) => {
    const exact = (it.amount / sum) * discountAmount
    const base = Math.floor(exact)
    return { item: it, base, rem: exact - base }
  })

  let allocated = shares.reduce((acc, s) => acc + s.base, 0)
  let leftover = discountAmount - allocated

  const sorted = [...shares].sort((a, b) => b.rem - a.rem)
  for (let i = 0; i < sorted.length && leftover > 0; i++) {
    sorted[i].base += 1
    leftover -= 1
  }

  for (const s of shares) {
    s.item.amount = Math.max(0, s.item.amount - s.base)
  }
}

/**
 * Finds where the top store/SII header ends WITHOUT ever skipping past real product items.
 */
function findItemsStartIndex(lines: string[]): number {
  let firstFooterIdx = lines.length
  for (let i = 0; i < lines.length; i++) {
    if (SUBTOTAL_LINE_PATTERN.test(lines[i]) || TOTAL_LINE_PATTERN.test(lines[i])) {
      firstFooterIdx = i
      break
    }
  }

  const searchLimit = Math.min(firstFooterIdx, Math.max(4, Math.ceil(lines.length * 0.5)))

  // 1. Explicit column header row ("CANT DESCRIPCION TOTAL" or "PRODUCTO PRECIO") is the clearest start
  for (let i = 0; i < searchLimit; i++) {
    if (TABLE_HEADER_PATTERNS.some((p) => p.test(lines[i]))) {
      return i + 1
    }
  }

  // 2. Otherwise walk down from line 0 through consecutive header/address lines,
  //    STOPPING immediately once we hit the first real product-with-price line!
  let startIdx = 0
  for (let i = 0; i < searchLimit; i++) {
    const line = lines[i]
    const isClearHeader =
      STRICT_HEADER_ANCHORS.some((p) => p.test(line)) ||
      ADDRESS_AND_STORE_PATTERNS.some((p) => p.test(line)) ||
      /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(line) ||
      /^[-=*_.:~•·\s]+$/.test(line)

    if (isClearHeader) {
      startIdx = i + 1
      continue
    }

    // Check if this line is already a real product line (stop advancing header boundary!)
    const pm = matchTrailingPrice(line)
    if (pm) {
      const nameBefore = line.slice(0, pm.index).trim()
      const letters = nameBefore.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '')
      if (
        letters.length >= 2 &&
        !looksLikeNonPriceTrailingNumber(nameBefore, pm.hasCurrencyOrSeparator, pm.amount)
      ) {
        break
      }
    }
  }

  return startIdx
}

/**
 * Parses raw or spatially-reconstructed OCR text from a Chilean receipt into editable items,
 * applying per-product and receipt-level discounts and verifying against the receipt's total.
 */
export function parseChileanReceiptText(rawText: string): ParsedReceiptResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 2)

  const items: ReceiptItem[] = []
  let detectedTipPercent: number | null = null
  let detectedSubtotal: number | null = null
  let detectedTotal: number | null = null
  let detectedDiscountTotal = 0
  let footerGeneralDiscount = 0

  const startIndex = findItemsStartIndex(lines)

  // Pattern for a 2-line quantity/multiplier row: "2 x 4.900  9.800", "1.00 UN x 5.400  5.400"
  const qtyCalcLineRegex =
    /^(\d{1,2})(?:[.,]\d{1,3})?\s*(?:un|und|u|kg|gr|lt|ml)?\s*[xX*]\s*[$§]?\s*[\d.,\s]+\s+([$§]?\s*[\d.,\s]+(?:\.-|[*]|[TAE])?)\s*$/i

  // Pattern for a prefix-only quantity line (e.g. "2 x 1.990" before item line on supermarket receipts)
  const prefixQtyOnlyRegex = /^(\d{1,2})(?:[.,]\d{1,3})?\s*(?:un|und|u)?\s*[xX*]\s*[$§]?\s*[\d.,]+$/i

  // Pattern for a standalone price line right under a product name ("$5.400" or "5.400")
  const standalonePriceRegex =
    /^([$§]?\s*\d{1,3}(?:\s*[.,]\s*[\dOo]{3})+|\$\s*\d{2,7})\s*(?:\.-|[*]|[TAE])?\s*$/i

  let pendingNameLine: string | null = null
  let pendingPrefixQty: number | null = null
  let pendingTotalLabel: 'subtotal' | 'total' | null = null
  let inFooter = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    // Handle 2-line TOTAL / SUBTOTAL where label was on previous line and price is on this line
    if (pendingTotalLabel) {
      const stand = line.match(standalonePriceRegex)
      if (stand) {
        const val = parsePriceToken(stand[1], { allowBareSmall: true })
        if (val !== null) {
          if (pendingTotalLabel === 'subtotal') {
            detectedSubtotal = Math.max(detectedSubtotal ?? 0, val)
          } else {
            detectedTotal = Math.max(detectedTotal ?? 0, val)
          }
          pendingTotalLabel = null
          continue
        }
      }
      pendingTotalLabel = null
    }

    // Always detect tip, subtotal, and grand total anywhere in the receipt
    if (TIP_LINE_PATTERN.test(line)) {
      const pctMatch = line.match(/(\d{1,2})\s*%/)
      detectedTipPercent = pctMatch ? Number.parseInt(pctMatch[1], 10) : 10
      pendingNameLine = null
      pendingPrefixQty = null
      if (i >= startIndex && items.length > 0) inFooter = true
      continue
    }

    if (SUBTOTAL_LINE_PATTERN.test(line)) {
      const pm = matchTrailingPrice(line)
      if (pm) {
        detectedSubtotal = Math.max(detectedSubtotal ?? 0, pm.amount)
      } else {
        pendingTotalLabel = 'subtotal'
      }
      pendingNameLine = null
      pendingPrefixQty = null
      if (i >= startIndex && items.length > 0) inFooter = true
      continue
    }

    if (TOTAL_LINE_PATTERN.test(line)) {
      const pm = matchTrailingPrice(line)
      if (pm) {
        detectedTotal = Math.max(detectedTotal ?? 0, pm.amount)
      } else {
        pendingTotalLabel = 'total'
      }
      pendingNameLine = null
      pendingPrefixQty = null
      if (i >= startIndex && items.length > 0) inFooter = true
      continue
    }

    // Ignore everything in top header zone
    if (i < startIndex) {
      continue
    }

    // Inside footer: still catch general receipt-level discounts (e.g. "DESCUENTO -2.000" between Subtotal & Total)
    if (inFooter) {
      const footerDisc = matchDiscountLine(line)
      if (footerDisc && !detectedTotal) {
        footerGeneralDiscount += footerDisc.discountAmount
        detectedDiscountTotal += footerDisc.discountAmount
      }
      continue
    }

    // Stop collecting items when encountering payment/tax footer markers AFTER items have been found
    if (items.length > 0 && FOOTER_STOP_PATTERNS.some((p) => p.test(line))) {
      inFooter = true
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    // Skip divider lines
    if (/^[-=*_.:~•·\s]+$/.test(line)) {
      pendingNameLine = null
      continue
    }

    // Product-level discount line (e.g. "DESC. PRODUCTO -600", "AHORRO 1.000-", "-$500"):
    // Subtract directly from the immediately preceding item!
    const discountMatch = matchDiscountLine(line)
    if (discountMatch) {
      if (items.length > 0) {
        const prev = items[items.length - 1]
        if (discountMatch.discountAmount <= prev.amount) {
          prev.amount = Math.max(0, prev.amount - discountMatch.discountAmount)
          detectedDiscountTotal += discountMatch.discountAmount
          if (!prev.name.includes('(c/dcto)')) {
            prev.name = `${prev.name} (c/dcto)`
          }
        } else {
          // Larger than single item -> treat as general discount to distribute later
          footerGeneralDiscount += discountMatch.discountAmount
          detectedDiscountTotal += discountMatch.discountAmount
        }
      }
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    // Skip noise/header/address/footer lines
    if (IGNORED_LINE_PATTERNS.some((pattern) => pattern.test(line))) {
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    // Skip date lines like 26/12/2026 or RUT lines
    if (/\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(line) || /\d{1,2}\.\d{3}\.\d{3}\s*-\s*[\dkK]/.test(line)) {
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    // Case 1: 2-line receipt item where current line is "2 x 4.500  9.000"
    const qtyCalcMatch = line.match(qtyCalcLineRegex)
    if (qtyCalcMatch && pendingNameLine) {
      const qty = Number.parseInt(qtyCalcMatch[1], 10)
      const price = parsePriceToken(qtyCalcMatch[2], { allowBareSmall: true })
      const cleaned = cleanItemName(pendingNameLine)
      if (price !== null && cleaned.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '').length >= 2) {
        items.push({
          id: createId('item'),
          name: qty > 1 ? `${qty}x ${cleaned}` : cleaned,
          amount: price,
          assignedPersonIds: [],
        })
      }
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    // Case 2: Standalone price line directly underneath a product name
    const standalonePriceMatch = line.match(standalonePriceRegex)
    if (standalonePriceMatch && pendingNameLine) {
      const price = parsePriceToken(standalonePriceMatch[1], { allowBareSmall: true })
      const cleaned = cleanItemName(pendingNameLine)
      if (price !== null && cleaned.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '').length >= 2) {
        items.push({
          id: createId('item'),
          name: pendingPrefixQty && pendingPrefixQty > 1 ? `${pendingPrefixQty}x ${cleaned}` : cleaned,
          amount: price,
          assignedPersonIds: [],
        })
      }
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    // Case 3: Prefix quantity line like "2 x 1.990" preceding item name + total
    const prefixQtyMatch = line.match(prefixQtyOnlyRegex)
    if (prefixQtyMatch) {
      pendingPrefixQty = Number.parseInt(prefixQtyMatch[1], 10)
      continue
    }

    // Case 4: Standard item line ending in a price
    const priceMatch = matchTrailingPrice(line)
    if (!priceMatch) {
      // Could be a product name whose price/qty is on the next line
      const letters = line.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '')
      if (letters.length >= 3 && !/^\d+$/.test(line) && !CITY_COMUNA_PATTERN.test(line)) {
        pendingNameLine = line
      } else {
        pendingNameLine = null
      }
      continue
    }

    let namePart = line.slice(0, priceMatch.index).trim()

    // Guard against address/local/reference numbers slipping through
    if (looksLikeNonPriceTrailingNumber(namePart, priceMatch.hasCurrencyOrSeparator, priceMatch.amount)) {
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    // Handle inline "unitPrice  lineTotal": e.g., "2 SCHOP KROSS 4.900 9.800" or "PISCO 2 x 5.500 11.000"
    let inlineQty: number | null = null
    const inlineMultMatch = namePart.match(/\s+(\d{1,2})\s*[xX*]\s*[$§]?\s*[\d.,]+\s*$/)
    if (inlineMultMatch && inlineMultMatch.index !== undefined) {
      inlineQty = Number.parseInt(inlineMultMatch[1], 10)
      namePart = namePart.slice(0, inlineMultMatch.index).trim()
    } else {
      const secondPrice = matchTrailingPrice(namePart)
      if (secondPrice && secondPrice.amount <= priceMatch.amount) {
        const beforeSecond = namePart.slice(0, secondPrice.index).trim()
        if (beforeSecond.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '').length >= 2) {
          namePart = beforeSecond
        }
      }
    }

    // Extract leading quantity like "2 SCHOP", "2x SCHOP", "2.00 SCHOP"
    const leadingQtyMatch = namePart.match(/^(\d{1,2})(?:[.,]0+)?\s*[xX*]?\s+(.+)$/)
    let displayName = ''
    let qtyNum = inlineQty ?? pendingPrefixQty ?? 1

    if (leadingQtyMatch) {
      const parsedQty = Number.parseInt(leadingQtyMatch[1], 10)
      const restCleaned = cleanItemName(leadingQtyMatch[2])
      if (restCleaned.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '').length >= 2) {
        qtyNum = parsedQty
        displayName = restCleaned
      } else {
        displayName = cleanItemName(namePart)
      }
    } else {
      displayName = cleanItemName(namePart)
    }

    // If namePart was empty/tiny (e.g., "2 x 5.000   10.000") try combining with pendingNameLine
    if (displayName.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '').length < 2 && pendingNameLine) {
      displayName = cleanItemName(pendingNameLine)
    }

    if (displayName.replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '').length < 2) {
      pendingNameLine = null
      pendingPrefixQty = null
      continue
    }

    const finalName = qtyNum > 1 && !/^\d+x\s/i.test(displayName) ? `${qtyNum}x ${displayName}` : displayName

    items.push({
      id: createId('item'),
      name: finalName,
      amount: priceMatch.amount,
      assignedPersonIds: [],
    })
    pendingNameLine = null
    pendingPrefixQty = null
  }

  // Drop any $0 free items (100% discounted)
  const nonZeroItems = items.filter((it) => it.amount > 0)

  // Apply general receipt-level discount proportionally if it makes items match detectedTotal
  if (footerGeneralDiscount > 0 && nonZeroItems.length > 0) {
    const sumBefore = nonZeroItems.reduce((acc, it) => acc + it.amount, 0)
    if (!detectedTotal || Math.abs(sumBefore - footerGeneralDiscount - detectedTotal) <= Math.abs(sumBefore - detectedTotal)) {
      applyProportionalDiscount(nonZeroItems, footerGeneralDiscount)
    }
  }

  // Post-check against detected subtotal/total:
  // If a stray first header line makes sum exceed total and removing it matches exactly, prune it
  const referenceTotal =
    detectedSubtotal && detectedTipPercent
      ? detectedSubtotal
      : detectedTotal ?? detectedSubtotal

  if (referenceTotal && nonZeroItems.length >= 2) {
    const sumAll = nonZeroItems.reduce((acc, it) => acc + it.amount, 0)
    if (sumAll > referenceTotal) {
      const sumWithoutFirst = sumAll - nonZeroItems[0].amount
      if (Math.abs(sumWithoutFirst - referenceTotal) <= 100 && Math.abs(sumAll - referenceTotal) > 100) {
        nonZeroItems.shift()
      }
    }
  }

  return {
    items: nonZeroItems,
    detectedTipPercent,
    detectedSubtotal,
    detectedTotal,
    detectedDiscountTotal,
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
