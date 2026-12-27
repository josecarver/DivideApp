import { createWorker } from 'tesseract.js'
import { parseChileanReceiptText, type ParsedReceiptResult } from './receiptParser'

export interface OcrProgressUpdate {
  percent: number
  label: string
}

/**
 * Preprocesses a receipt photo on an offscreen canvas (resize + grayscale + contrast boost)
 * to improve OCR accuracy on thermal paper receipts photographed on an iPhone.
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

    const maxDim = 1600
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight))
    const width = Math.max(1, Math.round(img.naturalWidth * scale))
    const height = Math.max(1, Math.round(img.naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return file

    ctx.drawImage(img, 0, 0, width, height)

    const imageData = ctx.getImageData(0, 0, width, height)
    const data = imageData.data

    // Grayscale + moderate contrast stretch for thermal paper readability
    const contrast = 1.38
    const intercept = 128 * (1 - contrast)
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      const boosted = Math.max(0, Math.min(255, luma * contrast + intercept))
      data[i] = boosted
      data[i + 1] = boosted
      data[i + 2] = boosted
    }

    ctx.putImageData(imageData, 0, 0)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png', 0.92)
    )
    return blob ?? file
  } finally {
    URL.revokeObjectURL(imageUrl)
  }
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
      if (message.status === 'loading tesseract core' || message.status === 'loading language traineddata') {
        const pct = Math.round(22 + (message.progress ?? 0) * 28)
        onProgress({ percent: pct, label: 'Cargando reconocimiento en español…' })
      } else if (message.status === 'recognizing text') {
        const pct = Math.round(50 + (message.progress ?? 0) * 46)
        onProgress({ percent: pct, label: 'Leyendo productos y precios…' })
      }
    },
  })

  try {
    const result = await worker.recognize(processedBlob)
    onProgress?.({ percent: 98, label: 'Ordenando productos encontrados…' })
    const parsed = parseChileanReceiptText(result.data.text || '')
    onProgress?.({ percent: 100, label: 'Escaneo completado' })
    return parsed
  } finally {
    await worker.terminate()
  }
}
