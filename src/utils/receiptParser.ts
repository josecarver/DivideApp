import { createId } from '../services/storage'
import type { ReceiptItem } from '../types/models'

export interface ParsedReceiptResult {
  items: ReceiptItem[]
  detectedTipPercent: number | null
  detectedSubtotal: number | null
  detectedTotal: number | null
  rawText: string
}

/**
 * Lines that indicate we are still inside the store/document header at the top of the receipt.
 */
const HEADER_ANCHOR_PATTERNS: RegExp[] = [
  /\br\.?\s*u\.?\s*t\.?\b/i,
  /\d{1,2}\.\d{3}\.\d{3}\s*-\s*[\dkK]/,
  /\bboleta\b/i,
  /\bfactura\b/i,
  /\bpre\s*-?\s*cuenta\b/i,
  /\bcomanda\b/i,
  /\bs\.?\s*i\.?\s*i\.?\b/i,
  /\bgiro\b/i,
  /\bcasa\s+matriz\b/i,
  /\bsucursal\b/i,
  /\bfolio\b/i,
  /\bfecha\b/i,
  /\bhora\b/i,
  /\bmesa\b/i,
  /\bgarz[oó]n\b/i,
  /\bmesero\b/i,
  /\batendido\b/i,
  /\bcajero\b/i,
  /\bcaja\b/i,
  /\borden\s*(n[°ºo]|#)?/i,
  /\bpedido\s*(n[°ºo]|#)?/i,
]

/**
 * Explicit table column headers that immediately precede the product list.
 */
const TABLE_HEADER_PATTERNS: RegExp[] = [
  /\b(cant|ctd|q)\b.*\b(desc|prod|art|det|item|nombre|precio|total|valor)\b/i,
  /\b(descripci[oó]n|producto|art[ií]culo|detalle)\b.*\b(precio|total|valor|monto|importe|p\.?\s*unit)\b/i,
  /^[-=*_.]{4,}$/,
]

/**
 * Store address, local/branch numbers, business legal names, Chilean cities/comunas,
 * phones, and non-item metadata that must NEVER be mistaken for a purchased item.
 */
const ADDRESS_AND_STORE_PATTERNS: RegExp[] = [
  // Chilean street/address prefixes
  /\b(av\.?|avda\.?|avenida|calle|pasaje|pje\.?|paseo|camino|cno\.?|ruta|alameda|diagonal|costanera|boulevard|blvd\.?|autopista|carretera|parcela|sitio|km\.?)\b/i,
  // Store unit / local / floor / mall identifiers (prevents "LOCAL 204" or "L. 112" becoming a price!)
  /\b(local|loc\.?|piso|oficina|of\.?|depto\.?|dpto\.?|m[oó]dulo|nivel|edificio|edif\.?|torre|bodega|estacionamiento|galer[ií]a|strip\s*center|mall|portal|centro\s+comercial)\b/i,
  /\b(loc|l)\.?\s*\d{1,4}\b/i,
  // Legal entity & business descriptions
  /\b(sp\.?a\.?|ltda\.?|limitada|e\.?i\.?r\.?l\.?|sociedad|comercial|inversiones|gastronom[ií]a|importadora|distribuidora|administradora|cencosud|walmart|rendic|supermercados?)\b/i,
  // Common Chilean cities & comunas in receipt headers
  /\b(santiago|providencia|las\s+condes|[nñ]u[nñ]oa|vitacura|lo\s+barnechea|la\s+reina|pe[nñ]alol[eé]n|macul|san\s+miguel|la\s+florida|puente\s+alto|maip[uú]|estaci[oó]n\s+central|recoleta|independencia|quilicura|huechuraba|conchal[ií]|renca|pudahuel|cerrillos|san\s+bernardo|vi[nñ]a\s+del\s+mar|valpara[ií]so|conc[oó]n|quilpu[eé]|concepci[oó]n|talcahuano|temuco|la\s+serena|coquimbo|antofagasta|iquique|arica|calama|copiap[oó]|rancagua|talca|chill[aá]n|valdivia|osorno|puerto\s+montt|puerto\s+varas|punta\s+arenas|coyhaique|regi[oó]n\s+metropolitana)\b/i,
  // Contact, web, phone, tax resolution
  /\b(direcci[oó]n|fono|tel[eé]fono|cel\.?|celular|whatsapp|contacto|correo|e-?mail|instagram|facebook|www\.|https?:\/\/)\b/i,
  /\+?56\s*9?\s*\d{3,4}/,
  /\bres\.?\s*ex\.?\b/i,
  /\bresoluci[oó]n\b/i,
  /\btimbre\b/i,
  /\bverifique\s+documento\b/i,
  /\bdocumento\s+tributario\b/i,
]

const IGNORED_LINE_PATTERNS: RegExp[] = [
  ...HEADER_ANCHOR_PATTERNS,
  ...ADDRESS_AND_STORE_PATTERNS,
  /\belectr[oó]nic[ao]\b/i,
  /\bneto\b/i,
  /\bi\.?\s*v\.?\s*a\.?\b/i,
  /\bexento\b/i,
  /\bafecto\b/i,
  /\bimpuesto\b/i,
  /\bvuelto\b/i,
  /\bcambio\b/i,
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
  /\bcomuna\b/i,
  /\bcomprobante\b/i,
  /\bautorizaci[oó]n\b/i,
  /\boperaci[oó]n\b/i,
  /\bc[oó]digo\b/i,
  /\bdescuento\b|\bdcto\.?\b|\bdesc\.?\b|\bahorro\b/i,
  /\bmedio\s+de\s+pago\b|\bforma\s+de\s+pago\b|\bdetalle\s+de\s+pago\b/i,
  /\bcant\b.*\bdesc/i,
  /\bproducto\b.*\bprecio\b/i,
  /\bdescripci[oó]n\b.*\b(total|valor|precio)\b/i,
  /\bpagado\b|\bpor\s+pagar\b|\bsaldo\b/i,
  /\bpersonas?\s*:\s*\d+/i,
  /\bcomensales?\b/i,
  /\bn[°ºo]\s*(boleta|folio|ticket|orden|pedido|mesa|caja|local|suc|op|aut|doc|cuenta)/i,
]

const SUBTOTAL_LINE_PATTERN = /\bsub\s*-?\s*total\b/i
const TOTAL_LINE_PATTERN =
  /\b(total\s+a\s+pagar|total\s+general|total\s+boleta|total\s+cuenta|total\s+con\s+propina|total\s+sin\s+propina|monto\s+total|total\s+venta|total\s+neto|total)\b/i
const TIP_LINE_PATTERN = /\b(propina|sugerida|servicio\s+10%|10%\s+sugerid|prop\.?\s*sug)/i

const FOOTER_STOP_PATTERNS: RegExp[] = [
  SUBTOTAL_LINE_PATTERN,
  TOTAL_LINE_PATTERN,
  TIP_LINE_PATTERN,
  /\b(monto\s+neto|valor\s+neto|total\s+neto)\b/i,
  /\bi\.?\s*v\.?\s*a\.?\s*(19\s*%)?\b/i,
  /\b(medio\s+de\s+pago|forma\s+de\s+pago|detalle\s+de\s+pago)\b/i,
  /\b(timbre\s+electr[oó]nico|verifique\s+documento|res\.?\s*ex\.?)\b/i,
]

/**
 * Normalizes spacing around thousands separators and OCR digit slips inside a candidate price token.
 */
function parsePriceToken(raw: string, opts?: { allowBareSmall?: boolean }): number | null {
  let cleaned = raw
    .trim()
    // Strip trailing tax indicators like "T", "A", "E", "*", ".-", "-"
    .replace(/\s*(?:\.-|[*†‡]|\b[TAE]\b)\s*$/i, '')
    .replace(/\.-\s*$/, '')
    // Strip leading currency sign (including common OCR misreads $ -> S, §)
    .replace(/^[$§]\s*/, '')
    .replace(/^S(?=\s*\d)/, '')
    .trim()

  // Reject negative amounts (discounts)
  if (/^-/.test(cleaned)) return null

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
    return val >= 100 && val <= 5000000 ? val : null
  }

  // Plain integer CLP (e.g., "4500", "12900", "990")
  if (/^\d{3,7}$/.test(cleaned)) {
    const val = Number.parseInt(cleaned, 10)
    if (val < 100 || val > 5000000) return null
    // Bare 4-digit years (1990..2035) without currency/separator are almost never a CLP price
    if (!opts?.allowBareSmall && val >= 1990 && val <= 2035 && !raw.includes('$')) {
      return null
    }
    return val
  }

  return null
}

/**
 * Extracts a formatted or plain CLP price from the right end of a line.
 */
function matchTrailingPrice(line: string): {
  amount: number
  index: number
  hasCurrencyOrSeparator: boolean
  rawMatch: string
} | null {
  // Prefer explicit currency/separator price at end (allowing spaced thousands, O->0 slips, and trailing tax code)
  const formattedRegex =
    /(?:[$§]|(?<=\s)S)?\s*(\d{1,3}(?:\s*[.,]\s*[\dOo]{3})+(?:[.,]00)?)\s*(?:\.-|[*]|[TAE])?\s*$/i
  const fmtMatch = line.match(formattedRegex)
  if (fmtMatch && fmtMatch.index !== undefined) {
    const full = fmtMatch[0]
    const parsed = parsePriceToken(full, { allowBareSmall: true })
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
  const plainRegex = /(?:^|\s)((?:[$§]\s*)?\d{3,7}(?:[.,]00)?)\s*(?:\.-|[*]|[TAE])?\s*$/i
  const plainMatch = line.match(plainRegex)
  if (plainMatch && plainMatch.index !== undefined) {
    const token = plainMatch[1]
    const hasDollar = /[$§]/.test(token)
    const parsed = parsePriceToken(plainMatch[0], { allowBareSmall: hasDollar })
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
function looksLikeNonPriceTrailingNumber(nameBeforeNumber: string, hasCurrencyOrSeparator: boolean, amount: number): boolean {
  if (hasCurrencyOrSeparator) return false

  const trimmed = nameBeforeNumber.trim()
  // Ends with N°, #, No., Num, Loc, Local, Piso, Of, Depto, Km, etc.
  if (/(?:n[°ºo]\.?|#|num\.?|loc\.?|local|piso|of\.?|oficina|depto\.?|dpto\.?|suc\.?|mesa|caja|folio|tel\.?|fono|cel\.?|cod\.?|c[oó]d\.?|aut\.?|op\.?|km\.?|ruta)\s*$/i.test(trimmed)) {
    return true
  }

  // Bare 3-4 digit number not ending in 0 or 5 or 9 (like street numbers "1842", "2347", "514", "863")
  // Real Chilean CLP prices without separators overwhelmingly end in 0, 5, or 9 (e.g. 4990, 5000, 1250, 999, 1490)
  const lastDigit = amount % 10
  if (amount < 10000 && lastDigit !== 0 && lastDigit !== 5 && lastDigit !== 9) {
    // Only reject if there's no leading quantity pattern like "2 SCHOP" or "1x CAFE"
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
    // Strip trailing unit abbreviations when dangling ("UN", "U", "EA")
    .replace(/\s+\b(?:UN|UND|U|C\/U)\b\s*$/i, '')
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
 * Finds where the top store/SII header ends so addresses, local numbers, and RUT metadata
 * above the item table are never parsed as purchased items.
 */
function findItemsStartIndex(lines: string[]): number {
  const limit = Math.min(lines.length, Math.max(4, Math.ceil(lines.length * 0.58)))

  // First stop scanning for header boundary once we hit subtotal/total
  let firstFooterIdx = lines.length
  for (let i = 0; i < lines.length; i++) {
    if (SUBTOTAL_LINE_PATTERN.test(lines[i]) || TOTAL_LINE_PATTERN.test(lines[i])) {
      firstFooterIdx = i
      break
    }
  }
  const searchLimit = Math.min(limit, firstFooterIdx)

  // 1. Explicit column header row ("CANT DESCRIPCION TOTAL" or "PRODUCTO PRECIO") is the strongest boundary
  for (let i = 0; i < searchLimit; i++) {
    if (TABLE_HEADER_PATTERNS[0].test(lines[i]) || TABLE_HEADER_PATTERNS[1].test(lines[i])) {
      return i + 1
    }
  }

  // 2. Otherwise find the last clear document/store header anchor (RUT, BOLETA, SII, GIRO, ADDRESS, FECHA, MESA)
  //    that appears BEFORE the first obvious product-with-formatted-price block.
  let lastHeaderAnchor = -1
  let consecutivePriceLines = 0

  for (let i = 0; i < searchLimit; i++) {
    const line = lines[i]
    const isHeaderMeta =
      HEADER_ANCHOR_PATTERNS.some((p) => p.test(line)) ||
      ADDRESS_AND_STORE_PATTERNS.some((p) => p.test(line)) ||
      /\d{1,2}[/-]\d{1,2}[/-]\d{2,4}/.test(line)

    if (isHeaderMeta) {
      // Only advance header boundary if we haven't already entered a clear multi-item product block
      if (consecutivePriceLines < 2) {
        lastHeaderAnchor = i
      }
      consecutivePriceLines = 0
      continue
    }

    const pm = matchTrailingPrice(line)
    if (pm && !looksLikeNonPriceTrailingNumber(line.slice(0, pm.index), pm.hasCurrencyOrSeparator, pm.amount)) {
      const nameOnly = line.slice(0, pm.index).replace(/[^a-zA-ZáéíóúñÁÉÍÓÚÑ]/g, '')
      if (nameOnly.length >= 3) {
        consecutivePriceLines++
      }
    }
  }

  return lastHeaderAnchor >= 0 ? lastHeaderAnchor + 1 : 0
}

/**
 * Parses raw or spatially-reconstructed OCR text from a Chilean receipt into editable items.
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

  const startIndex = findItemsStartIndex(lines)

  // Pattern for a 2-line quantity/multiplier row: "2 x 4.900  9.800", "1.00 UN x 5.400  5.400"
  const qtyCalcLineRegex =
    /^(\d{1,2})(?:[.,]\d{1,3})?\s*(?:un|und|u|kg|gr|lt|ml)?\s*[xX*]\s*[$§]?\s*[\d.,\s]+\s+([$§]?\s*[\d.,\s]+(?:\.-|[*]|[TAE])?)\s*$/i

  // Pattern for a prefix-only quantity line (e.g. "2 x 1.990" before item line on supermarket receipts)
  const prefixQtyOnlyRegex = /^(\d{1,2})(?:[.,]\d{1,3})?\s*(?:un|und|u)?\s*[xX*]\s*[$§]?\s*[\d.,]+$/i

  // Pattern for a standalone price line right under a product name ("$5.400" or "5.400")
  const standalonePriceRegex = /^([$§]?\s*\d{1,3}(?:\s*[.,]\s*\d{3})+|\$\s*\d{3,7})\s*(?:\.-|[*]|[TAE])?\s*$/i

  let pendingNameLine: string | null = null
  let pendingPrefixQty: number | null = null
  let inFooter = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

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
      }
      pendingNameLine = null
      pendingPrefixQty = null
      if (i >= startIndex && items.length > 0) inFooter = true
      continue
    }

    // Ignore everything in top header zone or once we've entered the receipt footer
    if (i < startIndex || inFooter) {
      continue
    }

    // Stop collecting items when encountering footer markers after items have been found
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

    // Skip negative discount lines (e.g., "PROMO -1.000" or "-500")
    if (/(?:^|\s)-\s*[$§]?\s*\d[\d.,]*/.test(line)) {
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
      if (letters.length >= 3 && !/^\d+$/.test(line)) {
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

  // Post-check: if a stray first item makes sum exceed detected subtotal/total and removing it matches exactly, prune it
  const referenceTotal = detectedSubtotal ?? detectedTotal
  if (referenceTotal && items.length >= 2) {
    const sumAll = items.reduce((acc, it) => acc + it.amount, 0)
    if (sumAll > referenceTotal) {
      const sumWithoutFirst = sumAll - items[0].amount
      if (Math.abs(sumWithoutFirst - referenceTotal) <= 100 && Math.abs(sumAll - referenceTotal) > 100) {
        items.shift()
      }
    }
  }

  return {
    items,
    detectedTipPercent,
    detectedSubtotal,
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
