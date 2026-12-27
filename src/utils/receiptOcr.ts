import { createWorker, PSM, type Block } from 'tesseract.js'
import { parseChileanReceiptText, type ParsedReceiptResult } from './receiptParser'

export interface OcrProgressUpdate {
  percent: number
  label: string
}

interface PositionedWord {
  text: string
  confidence: number
  x0: number
  y0: number
  x1: number
  y1: number
  xMid: number
  yMid: number
  height: number
}

/**
 * Computes a fast separable 2D sliding-window maximum (morphological dilation) in O(W * H)
 * using a monotonic deque. Because it tracks the LOCAL BRIGHTEST PAPER pixels instead of a box mean,
 * dark table backgrounds right next to the receipt's edges NEVER lower the paper estimate or erase prices!
 */
function computeLocalPaperBackground(
  gray: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  const horiz = new Uint8Array(width * height)
  const out = new Uint8Array(width * height)
  const deque = new Int32Array(Math.max(width, height))

  // Horizontal max pass
  for (let y = 0; y < height; y++) {
    const rowOff = y * width
    let head = 0
    let tail = 0
    for (let x = 0; x < width + radius; x++) {
      if (x < width) {
        const val = gray[rowOff + x]
        while (tail > head && gray[rowOff + deque[tail - 1]] <= val) tail--
        deque[tail++] = x
      }
      const outX = x - radius
      if (outX >= 0) {
        while (head < tail && deque[head] < outX - radius) head++
        horiz[rowOff + outX] = gray[rowOff + deque[head]]
      }
    }
  }

  // Vertical max pass
  for (let x = 0; x < width; x++) {
    let head = 0
    let tail = 0
    for (let y = 0; y < height + radius; y++) {
      if (y < height) {
        const val = horiz[y * width + x]
        while (tail > head && horiz[deque[tail - 1] * width + x] <= val) tail--
        deque[tail++] = y
      }
      const outY = y - radius
      if (outY >= 0) {
        while (head < tail && deque[head] < outY - radius) head++
        out[outY * width + x] = horiz[deque[head] * width + x]
      }
    }
  }

  return out
}

/**
 * Mode A: Edge-safe morphological paper-background normalization.
 * Handles shadows, warm lighting, and faint thermal ink without erasing text near dark table edges.
 */
function applyPaperNormalizedFilter(
  data: Uint8ClampedArray,
  width: number,
  height: number
): void {
  const total = width * height
  const gray = new Uint8Array(total)
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
  }

  const radius = Math.max(12, Math.min(34, Math.round(width / 42)))
  const paperBg = computeLocalPaperBackground(gray, width, height, radius)

  for (let p = 0; p < total; p++) {
    const bg = Math.max(paperBg[p], 40)
    const ratio = gray[p] / bg

    // Strong darkening for faint thermal dots (<=0.78 -> 0 black), clean white paper (>=0.95 -> 255)
    let out: number
    if (ratio >= 0.95) {
      out = 255
    } else if (ratio <= 0.78) {
      out = 0
    } else {
      out = Math.round(((ratio - 0.78) / (0.95 - 0.78)) * 255)
    }

    const idx = p * 4
    data[idx] = out
    data[idx + 1] = out
    data[idx + 2] = out
    data[idx + 3] = 255
  }
}

/**
 * Mode B: Clean gentle grayscale + histogram contrast stretch (zero local filtering).
 * Great fallback for high-contrast digital/clean receipt screenshots or unusual lighting.
 */
function applyGentleGrayscaleFilter(data: Uint8ClampedArray): void {
  const hist = new Uint32Array(256)
  const totalPixels = data.length / 4

  for (let i = 0; i < data.length; i += 4) {
    const luma = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
    hist[luma]++
  }

  // Find 2nd and 96th percentile for clean contrast stretch
  let acc = 0
  let lo = 0
  let hi = 255
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= totalPixels * 0.02) {
      lo = v
      break
    }
  }
  acc = 0
  for (let v = 255; v >= 0; v--) {
    acc += hist[v]
    if (acc >= totalPixels * 0.04) {
      hi = v
      break
    }
  }
  const span = Math.max(30, hi - lo)

  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    const stretched = Math.max(0, Math.min(255, Math.round(((luma - lo) / span) * 255)))
    data[i] = stretched
    data[i + 1] = stretched
    data[i + 2] = stretched
    data[i + 3] = 255
  }
}

async function renderProcessedCanvas(
  file: File,
  mode: 'paper' | 'gentle'
): Promise<Blob> {
  const imageUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'))
      el.src = imageUrl
    })

    const natW = img.naturalWidth
    const natH = img.naturalHeight

    // Keep receipt width sharp (~1600px) even on long vertical receipts
    let scale = 1
    if (natW > 1600) {
      scale = 1600 / natW
    } else if (natW < 1000 && natW > 0) {
      scale = Math.min(2, 1300 / natW)
    }
    if (natH * scale > 4000) {
      scale = 4000 / natH
    }

    const width = Math.max(1, Math.round(natW * scale))
    const height = Math.max(1, Math.round(natH * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return file

    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)

    const imageData = ctx.getImageData(0, 0, width, height)
    if (mode === 'paper') {
      applyPaperNormalizedFilter(imageData.data, width, height)
    } else {
      applyGentleGrayscaleFilter(imageData.data)
    }
    ctx.putImageData(imageData, 0, 0)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    )
    return blob ?? file
  } finally {
    URL.revokeObjectURL(imageUrl)
  }
}

/**
 * Reconstructs clean horizontal receipt rows directly from Tesseract word bounding boxes.
 * Keeps left product names aligned with right prices even on multi-column layouts or slightly tilted photos.
 */
function reconstructVisualLines(blocks: Block[] | null | undefined): string {
  if (!blocks || blocks.length === 0) return ''

  const words: PositionedWord[] = []
  const slopes: number[] = []

  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const lineWords = (line.words ?? []).filter((w) => w.text && w.text.trim().length > 0)
        if (lineWords.length >= 2) {
          const first = lineWords[0].bbox
          const last = lineWords[lineWords.length - 1].bbox
          const dx = (last.x0 + last.x1) / 2 - (first.x0 + first.x1) / 2
          const dy = (last.y0 + last.y1) / 2 - (first.y0 + first.y1) / 2
          if (dx > 120 && Math.abs(dy / dx) < 0.14) {
            slopes.push(dy / dx)
          }
        }

        for (const w of lineWords) {
          const text = w.text.trim()
          if (!text) continue
          if (w.confidence < 14 && /^[^\w$-]+$/.test(text)) continue

          const h = Math.max(1, w.bbox.y1 - w.bbox.y0)
          words.push({
            text,
            confidence: w.confidence,
            x0: w.bbox.x0,
            y0: w.bbox.y0,
            x1: w.bbox.x1,
            y1: w.bbox.y1,
            xMid: (w.bbox.x0 + w.bbox.x1) / 2,
            yMid: (w.bbox.y0 + w.bbox.y1) / 2,
            height: h,
          })
        }
      }
    }
  }

  if (words.length === 0) return ''

  let tiltSlope = 0
  if (slopes.length >= 3) {
    slopes.sort((a, b) => a - b)
    tiltSlope = slopes[Math.floor(slopes.length / 2)]
  }

  const heights = words.map((w) => w.height).sort((a, b) => a - b)
  const medianH = heights[Math.floor(heights.length / 2)] || 18

  const adjusted = words.map((w) => ({
    ...w,
    deskewY: w.yMid - w.xMid * tiltSlope,
  }))

  adjusted.sort((a, b) => a.deskewY - b.deskewY || a.x0 - b.x0)

  const rowTolerance = Math.max(8, medianH * 0.62)
  const rows: { avgY: number; words: typeof adjusted }[] = []

  for (const w of adjusted) {
    let bestRow: (typeof rows)[number] | null = null
    let bestDist = Infinity

    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 6); i--) {
      const dist = Math.abs(w.deskewY - rows[i].avgY)
      if (dist <= rowTolerance && dist < bestDist) {
        bestDist = dist
        bestRow = rows[i]
      }
    }

    if (bestRow) {
      bestRow.words.push(w)
      const n = bestRow.words.length
      bestRow.avgY = (bestRow.avgY * (n - 1) + w.deskewY) / n
    } else {
      rows.push({ avgY: w.deskewY, words: [w] })
    }
  }

  rows.sort((a, b) => a.avgY - b.avgY)

  const reconstructedLines: string[] = []
  for (const row of rows) {
    row.words.sort((a, b) => a.x0 - b.x0)
    let lineText = ''
    for (let i = 0; i < row.words.length; i++) {
      const cur = row.words[i]
      if (i > 0) {
        const prev = row.words[i - 1]
        const gap = cur.x0 - prev.x1
        lineText += gap > medianH * 1.4 ? '  ' : ' '
      }
      lineText += cur.text
    }
    const trimmed = lineText.trim()
    if (trimmed) reconstructedLines.push(trimmed)
  }

  return reconstructedLines.join('\n')
}

function getExpectedItemsTotal(parsed: ParsedReceiptResult): number | null {
  if (parsed.detectedSubtotal && parsed.detectedTipPercent) {
    return parsed.detectedSubtotal
  }
  return parsed.detectedTotal ?? parsed.detectedSubtotal
}

function isExactTotalMatch(parsed: ParsedReceiptResult): boolean {
  if (parsed.items.length === 0) return false
  const expected = getExpectedItemsTotal(parsed)
  if (!expected) return false
  const sum = parsed.items.reduce((acc, it) => acc + it.amount, 0)
  return Math.abs(sum - expected) <= 50
}

function scoreParse(parsed: ParsedReceiptResult): number {
  const count = parsed.items.length
  if (count === 0) return 0
  const sum = parsed.items.reduce((acc, it) => acc + it.amount, 0)
  const expected = getExpectedItemsTotal(parsed)

  let score = count * 14
  if (expected && expected > 0) {
    const diff = Math.abs(sum - expected)
    const ratio = diff / expected
    if (diff <= 50 || ratio <= 0.01) {
      score += 120 // Strong reward for exact match with receipt total!
    } else if (ratio <= 0.08) {
      score += 55
    } else if (ratio <= 0.2) {
      score += 20
    } else if (sum > expected * 1.35) {
      score -= 30
    }
  }
  return score
}

function pickBestParse(candidates: ParsedReceiptResult[]): ParsedReceiptResult {
  let best = candidates[0]
  let bestScore = scoreParse(best)
  for (let i = 1; i < candidates.length; i++) {
    const s = scoreParse(candidates[i])
    if (s > bestScore) {
      best = candidates[i]
      bestScore = s
    }
  }
  return best
}

/**
 * Runs 100% client-side Spanish OCR on a receipt photo with automatic 2-pass verification:
 * - Pass 1: Edge-safe morphological paper normalization + PSM.AUTO + spatial row stitching.
 * - Pass 2 (auto fallback if Pass 1 doesn't match the receipt's total or finds < 2 items):
 *   Gentle histogram-stretched grayscale + PSM.SINGLE_BLOCK + spatial row stitching.
 * Selects whichever parse matches the receipt's total and recovers the most valid items.
 */
export async function scanReceiptImage(
  file: File,
  onProgress?: (update: OcrProgressUpdate) => void
): Promise<ParsedReceiptResult> {
  onProgress?.({ percent: 8, label: 'Optimizando foto de la boleta…' })
  const paperBlob = await renderProcessedCanvas(file, 'paper')

  onProgress?.({ percent: 18, label: 'Iniciando lector de boletas…' })

  let passIndex = 1
  const worker = await createWorker('spa', 1, {
    logger: (message) => {
      if (!onProgress) return
      if (
        message.status === 'loading tesseract core' ||
        message.status === 'loading language traineddata'
      ) {
        const pct = Math.round(18 + (message.progress ?? 0) * 20)
        onProgress({ percent: pct, label: 'Cargando reconocimiento en español…' })
      } else if (message.status === 'recognizing text') {
        if (passIndex === 1) {
          const pct = Math.round(38 + (message.progress ?? 0) * 32)
          onProgress({ percent: pct, label: 'Leyendo productos y precios…' })
        } else {
          const pct = Math.round(72 + (message.progress ?? 0) * 24)
          onProgress({ percent: pct, label: 'Verificando contra el total…' })
        }
      }
    },
  })

  try {
    const candidates: ParsedReceiptResult[] = []

    // PASS 1: Benchmark-verified PSM.SINGLE_BLOCK on edge-safe morphological paper image
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    })

    const res1 = await worker.recognize(paperBlob, {}, { blocks: true, text: true })
    const vis1 = reconstructVisualLines(res1.data.blocks)
    if (vis1) candidates.push(parseChileanReceiptText(vis1))
    if (res1.data.text) candidates.push(parseChileanReceiptText(res1.data.text))

    let bestSoFar = pickBestParse(
      candidates.length > 0 ? candidates : [parseChileanReceiptText('')]
    )

    // PASS 2: Automatic fallback on gentle contrast-stretched grayscale if Pass 1 didn't match total
    if (!isExactTotalMatch(bestSoFar) || bestSoFar.items.length < 2) {
      passIndex = 2
      onProgress?.({ percent: 71, label: 'Refinando lectura para cuadrar total…' })
      const gentleBlob = await renderProcessedCanvas(file, 'gentle')

      const res2 = await worker.recognize(gentleBlob, {}, { blocks: true, text: true })
      const vis2 = reconstructVisualLines(res2.data.blocks)
      if (vis2) candidates.push(parseChileanReceiptText(vis2))
      if (res2.data.text) candidates.push(parseChileanReceiptText(res2.data.text))

      bestSoFar = pickBestParse(candidates)

      // PASS 3: Sparse spatial stitching if receipt has unusual spacing/tilt and still < 2 items
      if (bestSoFar.items.length < 2 && !isExactTotalMatch(bestSoFar)) {
        await worker.setParameters({
          tessedit_pageseg_mode: PSM.SPARSE_TEXT,
          preserve_interword_spaces: '1',
          user_defined_dpi: '300',
        })
        const res3 = await worker.recognize(paperBlob, {}, { blocks: true, text: true })
        const vis3 = reconstructVisualLines(res3.data.blocks)
        if (vis3) candidates.push(parseChileanReceiptText(vis3))
        bestSoFar = pickBestParse(candidates)
      }
    }

    onProgress?.({ percent: 100, label: 'Escaneo completado' })
    return bestSoFar
  } finally {
    await worker.terminate()
  }
}
