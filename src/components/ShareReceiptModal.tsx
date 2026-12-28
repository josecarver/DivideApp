import { useEffect, useState } from 'react'
import { Check, Copy, Download, Image as ImageIcon, MessageCircle, Share2 } from 'lucide-react'
import {
  generateReceiptImage,
  type GeneratedReceiptImage,
  type ReceiptSharePayload,
} from '../utils/receiptImage'
import { copyToClipboard, openWhatsAppShare } from '../utils/whatsapp'

interface ShareReceiptModalProps {
  title?: string
  payload: ReceiptSharePayload
  whatsappText: string
  onClose: () => void
}

function triggerDownload(dataUrl: string, filename: string) {
  const link = document.createElement('a')
  link.href = dataUrl
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}

export function ShareReceiptModal({
  title = 'Compartir cuenta',
  payload,
  whatsappText,
  onClose,
}: ShareReceiptModalProps) {
  const [generated, setGenerated] = useState<GeneratedReceiptImage | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [actionNotice, setActionNotice] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    generateReceiptImage(payload)
      .then((res) => {
        if (active) setGenerated(res)
      })
      .catch(() => {
        if (active) setErrorMsg('No se pudo generar la vista previa de la boleta.')
      })
    return () => {
      active = false
    }
  }, [payload])

  function showNotice(msg: string) {
    setActionNotice(msg)
    window.setTimeout(() => setActionNotice(null), 2400)
  }

  async function handleShareImage() {
    if (!generated) return

    const canShareFiles =
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [generated.file] })

    if (canShareFiles) {
      try {
        await navigator.share({
          files: [generated.file],
          title: `VaquitaApp — ${title}`,
        })
        return
      } catch (err) {
        // User cancelled native share sheet: do not force download
        if (err instanceof DOMException && err.name === 'AbortError') {
          return
        }
      }
    }

    // Fallback (desktop browsers without Web Share files support): download crisp PNG
    triggerDownload(generated.dataUrl, generated.filename)
    showNotice('Imagen guardada · lista para enviar')
  }

  function handleDownloadImage() {
    if (!generated) return
    triggerDownload(generated.dataUrl, generated.filename)
    showNotice('Boleta guardada en tus descargas')
  }

  async function handleCopyText() {
    const ok = await copyToClipboard(whatsappText)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div className="modal-sheet share-receipt-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="section-title">{title}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>

        <div className="share-receipt-body">
          <div className="receipt-preview-stage">
            {generated ? (
              <img
                src={generated.dataUrl}
                alt="Vista previa estilo boleta"
                className="receipt-preview-img"
              />
            ) : errorMsg ? (
              <p className="payer-hint" style={{ padding: 18, textAlign: 'center' }}>
                {errorMsg}
              </p>
            ) : (
              <div className="receipt-preview-loading">
                <ImageIcon size={20} />
                <span>Generando boleta…</span>
              </div>
            )}
          </div>

          {actionNotice && (
            <div className="share-notice-pill" role="status">
              <Check size={13} strokeWidth={2.8} />
              <span>{actionNotice}</span>
            </div>
          )}

          <div className="share-actions-stack">
            <button
              id="share-receipt-image-btn"
              type="button"
              className="btn btn-primary btn-block"
              disabled={!generated}
              onClick={handleShareImage}
            >
              <Share2 size={16} />
              Enviar como imagen (boleta)
            </button>

            <div className="share-secondary-grid">
              <button
                id="share-receipt-whatsapp-btn"
                type="button"
                className="btn btn-whatsapp btn-sm"
                style={{ minHeight: 38, fontSize: '0.78rem' }}
                onClick={() => openWhatsAppShare(whatsappText)}
              >
                <MessageCircle size={14} />
                WhatsApp texto
              </button>
              <button
                id="share-receipt-download-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ minHeight: 38, fontSize: '0.78rem' }}
                disabled={!generated}
                onClick={handleDownloadImage}
              >
                <Download size={14} />
                Guardar PNG
              </button>
              <button
                id="share-receipt-copy-btn"
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ minHeight: 38, fontSize: '0.78rem' }}
                onClick={handleCopyText}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copiado' : 'Copiar texto'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
