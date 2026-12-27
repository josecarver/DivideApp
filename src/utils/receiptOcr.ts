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
 * Adaptive local illumination normalization using a fast 2D integral image.
 * Removes uneven bar/restaurant lighting, shadows across thermal paper, and paper grain
 * while preserving anti-aliased digit edges for Tesseract's LSTM engine.
 */
function normalizeThermalReceiptPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number
): void {
  const totalPixels = width * height
  const gray = new Uint8Array(totalPixels)

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])
  }

  // Build 2D summed-area table (width + 1) x (height + 1)
  const stride = width + 1
  const integral = new Float64Array(stride * (height + 1))
  for (let y = 0; y < height; y++) {
    let rowSum = 0
    const rowOff = y * width
    const intCur = (y + 1) * stride
    const intPrev = y * stride
    for (let x = 0; x < width; x++) {
      rowSum += gray[rowOff + x]
      integral[intCur + x + 1] = integral[intPrev + x + 1] + rowSum
    }
  }

  // Local background window ~3.5% of receipt width (covers text strokes, tracks shadows)
  const radius = Math.max(16, Math.min(54, Math.round(width / 28)))

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius)
    const y1 = Math.min(height - 1, y + radius)
    const rowTop = y0 * stride
    const rowBot = (y1 + 1) * stride
    const hBox = y1 - y0 + 1
    const rowOff = y * width

    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius)
      const x1 = Math.min(width - 1, x + radius)
      const area = hBox * (x1 - x0 + 1)

      const boxSum =
        integral[rowBot + x1 + 1] -
        integral[rowTop + x1 + 1] -
        integral[rowBot + x0] +
        integral[rowTop + x0]
      const localMean = boxSum / area

      // Ratio relative to local paper background
      const ratio = gray[rowOff + x] / Math.max(localMean, 28)

      // Soft anti-aliased stretch: <=0.64 ink -> 0 (black), >=0.95 paper -> 255 (white)
      let out: number
      if (ratio >= 0.95) {
        out = 255
      } else if (ratio <= 0.64) {
        out = 0
      } else {
        out = Math.round(((ratio - 0.64) / (0.95 - 0.64)) * 255)
      }

      const idx = (rowOff + x) * 4
      data[idx] = out
      data[idx + 1] = out
      data[idx + 2] = out
      data[idx + 3] = 255
    }
  }
}

/**
 * Preprocesses a receipt photo on an offscreen canvas:
 * - Width-aware scaling so tall thermal receipts stay sharp (up to 1500px wide)
 * - Adaptive local illumination normalization to handle shadows & faint thermal ink
 */
async function preprocessReceiptImage(file: File): Promise<Blob> {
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

    // Keep receipt width sharp (~1500px) even for very tall receipts; allow modest upscale on tiny photos
    let scale = 1
    if (natW > 1500) {
      scale = 1500 / natW
    } else if (natW < 900 && natW > 0) {
      scale = Math.min(1.8, 1200 / natW)
    }
    if (natH * scale > 3800) {
      scale = 3800 / natH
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
    normalizeThermalReceiptPixels(imageData.data, width, height)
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
 * Prevents column-splitting (where product names and prices get separated into different lines)
 * and compensates for slight photo tilt.
 */
function reconstructVisualLines(blocks: Block[] | null | undefined): string {
  if (!blocks || blocks.length === 0) return ''

  const words: PositionedWord[] = []
  const slopes: number[] = []

  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const lineWords = (line.words ?? []).filter((w) => w.text && w.text.trim().length > 0)
        // Estimate mild skew from wide multi-word lines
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
          // Drop ultra-low-confidence stray single punctuation artifacts
          if (w.confidence < 16 && /^[^\w$]+$/.test(text)) continue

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

  // Median skew slope to de-tilt slightly angled phone photos
  let tiltSlope = 0
  if (slopes.length >= 3) {
    slopes.sort((a, b) => a - b)
    tiltSlope = slopes[Math.floor(slopes.length / 2)]
  }

  // Median word height
  const heights = words.map((w) => w.height).sort((a, b) => a - b)
  const medianH = heights[Math.floor(heights.length / 2)] || 18

  // Adjust yMid by tiltSlope so left & right columns share the same horizontal y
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

    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 5); i--) {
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
        // Preserve wide column separator as double space
        lineText += gap > medianH * 1.4 ? '  ' : ' '
      }
      lineText += cur.text
    }
    const trimmed = lineText.trim()
    if (trimmed) reconstructedLines.push(trimmed)
  }

  return reconstructedLines.join('\n')
}

/**
 * Runs 100% client-side Spanish OCR on a receipt image and parses Chilean receipt line items.
 */
export async function scanReceiptImage(
  file: File,
  onProgress?: (update: OcrProgressUpdate) => void
): Promise<ParsedReceiptResult> {
  onProgress?.({ percent: 10, label: 'Optimizando imagen de la boleta…' })
  const processedBlob = await preprocessReceiptImage(file)

  onProgress?.({ percent: 22, label: 'Iniciando lector de boletas…' })

  const worker = await createWorker('spa', 1, {
    logger: (message) => {
      if (!onProgress) return
      if (
        message.status === 'loading tesseract core' ||
        message.status === 'loading language traineddata'
      ) {
        const pct = Math.round(22 + (message.progress ?? 0) * 28)
        onProgress({ percent: pct, label: 'Cargando reconocimiento en español…' })
      } else if (message.status === 'recognizing text') {
        const pct = Math.round(50 + (message.progress ?? 0) * 44)
        onProgress({ percent: pct, label: 'Leyendo productos y precios…' })
      }
    },
  })

  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    })

    const result = await worker.recognize(processedBlob, {}, { blocks: true, text: true })
    onProgress?.({ percent: 96, label: 'Ordenando productos encontrados…' })

    const visualText = reconstructVisualLines(result.data.blocks)
    const rawText = result.data.text || ''

    // Parse spatially reconstructed rows first; compare with raw text and keep the richer/better-matching parse
    const visualParsed = parseChileanReceiptText(visualText || rawText)
    const rawParsed = visualText ? parseChileanReceiptText(rawText) : visualParsed

    const chosen = chooseBetterParse(visualParsed, rawParsed)
    onProgress?.({ percent: 100, label: 'Escaneo completado' })
    return chosen
  } finally {
    await worker.terminate()
  }
}

function scoreParse(parsed: ParsedReceiptResult): number {
  const count = parsed.items.length
  if (count === 0) return 0
  const sum = parsed.items.reduce((acc, it) => acc + it.amount, 0)
  const refTotal = parsed.detectedSubtotal ?? parsed.detectedTotal
  let score = count * 10
  if (refTotal && refTotal > 0) {
    const diffRatio = Math.abs(sum - refTotal) / refTotal
    if (diffRatio <= 0.02) score += 60
    else if (diffRatio <= 0.12) score += 30
    else if (sum > refTotal * 1.35) score -= 25
  }
  return score
}

function chooseBetterParse(a: ParsedReceiptResult, b: ParsedReceiptResult): ParsedReceiptResult {
  return scoreParse(a) >= scoreParse(b) ? a : b
}
