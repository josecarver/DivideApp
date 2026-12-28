import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarRange,
  ChevronRight,
  Pencil,
  ReceiptText,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react'
import { normalizeName } from '../services/storage'
import type { SavedSplit } from '../types/models'
import { formatCLP } from '../utils/currency'
import { buildWhatsAppSummary } from '../utils/whatsapp'
import { AddBoletaToEventModal } from './AddBoletaToEventModal'
import { CowMascot } from './CowMascot'
import { ShareReceiptModal } from './ShareReceiptModal'

interface SplitHistoryViewProps {
  splits: SavedSplit[]
  activeEvents: SavedSplit[]
  closedEventsCount: number
  selectedId: string | null
  onSelectId: (
    id: string | null,
    mode?: 'push' | 'back' | 'silentPop' | 'replace'
  ) => void
  onBack: () => void
  onEditSplit: (split: SavedSplit) => void
  onDeleteSplit: (splitId: string) => void
  onMergeBoletaToEvent: (params: {
    boleta: SavedSplit
    targetEventId?: string | null
    newEventName?: string
  }) => SavedSplit
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

function formatDateBadge(dateISO?: string): string {
  if (!dateISO) return ''
  try {
    return new Intl.DateTimeFormat('es-CL', {
      day: 'numeric',
      month: 'short',
    }).format(new Date(dateISO))
  } catch {
    return ''
  }
}

export function SplitHistoryView({
  splits,
  activeEvents,
  closedEventsCount,
  selectedId,
  onSelectId,
  onBack,
  onEditSplit,
  onDeleteSplit,
  onMergeBoletaToEvent,
}: SplitHistoryViewProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [showSearch, setShowSearch] = useState(false)
  const [showAddToEventModal, setShowAddToEventModal] = useState(false)
  const [showShareModal, setShowShareModal] = useState(false)

  useEffect(() => {
    setShowAddToEventModal(false)
    setShowShareModal(false)
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [selectedId])

  const selectedSplit = useMemo(
    () => (selectedId ? splits.find((s) => s.id === selectedId) ?? null : null),
    [splits, selectedId]
  )

  const filteredSplits = useMemo(() => {
    const q = normalizeName(searchQuery)
    if (!q) return splits
    return splits.filter((split) => {
      const peopleNames = split.people.map((p) => p.name).join(' ')
      const itemNames = split.items.map((i) => i.name).join(' ')
      const expNames = (split.eventExpenses ?? []).map((e) => e.description).join(' ')
      return normalizeName(`${split.eventName} ${peopleNames} ${itemNames} ${expNames}`).includes(q)
    })
  }, [splits, searchQuery])

  // ========================================================================
  // DETAIL VIEW FOR A SAVED SPLIT
  // ========================================================================
  if (selectedSplit) {
    const isEvento = selectedSplit.kind === 'evento'
    const isMultiPayer = isEvento || selectedSplit.payers.length > 1
    const waMessage = buildWhatsAppSummary(selectedSplit)
    const discAmt = selectedSplit.discountAmount ?? 0

    return (
      <>
        <div className="step-nav-bar">
          <button
            type="button"
            className="back-link"
            onClick={() => onSelectId(null, 'back')}
          >
            <ArrowLeft size={17} />
            Historial
          </button>
        </div>

        <section className="hero-summary">
          <span className="hero-event-tag">
            {isEvento ? 'Evento' : 'Boleta'} · {formatDateBadge(selectedSplit.dateISO)}
          </span>
          <div className="hero-total-row">
            <h1 className="page-title" style={{ fontSize: '1.16rem', flex: 1, minWidth: 0 }}>
              {selectedSplit.eventName}
            </h1>
            <span className="hero-total-amount tabular" style={{ fontSize: '1.42rem' }}>
              {formatCLP(selectedSplit.grandTotal)}
            </span>
          </div>

          {isEvento ? (
            <span className="hero-mode-label tabular">
              {(selectedSplit.eventExpenses ?? []).length}{' '}
              {(selectedSplit.eventExpenses ?? []).length === 1 ? 'compra' : 'compras'} ·{' '}
              {selectedSplit.people.length} personas
            </span>
          ) : (
            (discAmt > 0 || selectedSplit.tipAmount > 0) && (
              <span className="hero-mode-label tabular">
                Subtotal {formatCLP(selectedSplit.subtotal)}
                {discAmt > 0 ? ` − dcto ${formatCLP(discAmt)}` : ''}
                {selectedSplit.tipAmount > 0
                  ? ` + propina ${selectedSplit.tipPercent}% (${formatCLP(selectedSplit.tipAmount)})`
                  : ''}
              </span>
            )
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
            <button
              id="history-share-btn"
              type="button"
              className="btn btn-whatsapp btn-sm"
              style={{ flex: 1, minHeight: 34, fontSize: '0.81rem' }}
              onClick={() => setShowShareModal(true)}
            >
              <Share2 size={13} />
              Compartir
            </button>
            <button
              id="history-edit-btn"
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ flex: 1, minHeight: 34, fontSize: '0.81rem' }}
              onClick={() => onEditSplit(selectedSplit)}
            >
              <Pencil size={13} />
              Editar
            </button>
            <button
              id="history-delete-btn"
              type="button"
              className="icon-action-btn is-danger"
              style={{ width: 34, height: 34 }}
              onClick={() => {
                onDeleteSplit(selectedSplit.id)
                onSelectId(null, 'silentPop')
              }}
              aria-label="Eliminar del historial"
              title="Eliminar"
            >
              <Trash2 size={14} />
            </button>
          </div>

          {!isEvento && (
            <button
              id="history-add-to-event-btn"
              type="button"
              className="merge-event-btn is-compact"
              style={{ marginTop: 8 }}
              onClick={() => setShowAddToEventModal(true)}
            >
              <CalendarRange size={14} />
              <span>Sumar a un evento</span>
            </button>
          )}
        </section>

        {showShareModal && (
          <ShareReceiptModal
            title={selectedSplit.eventName}
            payload={{ kind: 'split', split: selectedSplit }}
            whatsappText={waMessage}
            onClose={() => setShowShareModal(false)}
          />
        )}

        {showAddToEventModal && !isEvento && (
          <AddBoletaToEventModal
            boletaName={selectedSplit.eventName}
            boletaTotal={selectedSplit.grandTotal}
            activeEvents={activeEvents}
            closedEventsCount={closedEventsCount}
            onClose={() => setShowAddToEventModal(false)}
            onSelectEvent={(eventId) => {
              const merged = onMergeBoletaToEvent({
                boleta: selectedSplit,
                targetEventId: eventId,
              })
              setShowAddToEventModal(false)
              onSelectId(merged.id, 'replace')
            }}
            onCreateEvent={(newName) => {
              const merged = onMergeBoletaToEvent({
                boleta: selectedSplit,
                targetEventId: null,
                newEventName: newName,
              })
              setShowAddToEventModal(false)
              onSelectId(merged.id, 'replace')
            }}
          />
        )}

        {/* Per-person breakdown */}
        {selectedSplit.shares.map((share) => {
          const isSinglePayer = !isMultiPayer && share.paidAmount > 0
          const isCreditor = isMultiPayer && share.netBalance > 0
          const isDebtor = isMultiPayer && share.netBalance < 0
          const isSettled = isMultiPayer && share.netBalance === 0

          return (
            <article key={share.personId} className="person-share-card">
              <div className="person-share-head">
                <div className="person-share-identity">
                  <span className={`person-avatar person-avatar-lg avatar-c${share.colorIndex}`}>
                    {getInitials(share.personName)}
                  </span>
                  <div>
                    <div className="person-share-name">{share.personName}</div>
                    {isSinglePayer && <span className="payer-badge">Pagó la cuenta</span>}
                    {isMultiPayer && share.paidAmount > 0 && (
                      <span className="payer-badge tabular">
                        {isEvento ? 'Gastó' : 'Pagó'} {formatCLP(share.paidAmount)}
                      </span>
                    )}
                  </div>
                </div>

                {isMultiPayer ? (
                  <div className="net-col">
                    <span
                      className={`net-label ${
                        isCreditor ? 'is-credit' : isDebtor ? 'is-debt' : ''
                      }`}
                    >
                      {isCreditor ? 'Le deben' : isDebtor ? 'Debe transferir' : 'Al día'}
                    </span>
                    <span className="person-share-amount tabular">
                      {isSettled ? '$0' : formatCLP(Math.abs(share.netBalance))}
                    </span>
                  </div>
                ) : (
                  <span className="person-share-amount tabular">{formatCLP(share.total)}</span>
                )}
              </div>

              {selectedSplit.mode === 'by_item' ? (
                <div className="share-items-list">
                  {share.items.map((it) => (
                    <div key={`${it.itemId}-${it.name}`} className="share-item-line">
                      <span className="share-item-left">
                        <span>{it.name}</span>
                        {it.sharedWithCount > 1 && (
                          <span className="share-fraction">1/{it.sharedWithCount}</span>
                        )}
                      </span>
                      <span className="tabular">{formatCLP(it.shareAmount)}</span>
                    </div>
                  ))}
                  {(share.discount ?? 0) > 0 && (
                    <div className="share-item-line totals-discount">
                      <span>Descuento</span>
                      <span className="tabular">-{formatCLP(share.discount!)}</span>
                    </div>
                  )}
                  {share.tip > 0 && (
                    <div className="share-item-line">
                      <span>Propina ({selectedSplit.tipPercent}%)</span>
                      <span className="tabular">{formatCLP(share.tip)}</span>
                    </div>
                  )}
                  {isMultiPayer && (
                    <div className="share-item-line share-paid-line">
                      <span>{isEvento ? 'Le corresponde del evento' : 'Consumo total'}</span>
                      <span className="tabular">{formatCLP(share.total)}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="share-items-list">
                  <div className="share-item-line">
                    <span>Parte igual entre {selectedSplit.people.length} personas</span>
                    <span className="tabular">{formatCLP(share.total)}</span>
                  </div>
                </div>
              )}
            </article>
          )
        })}

        {/* Transfers */}
        {selectedSplit.transfers.length > 0 && (
          <section className="card">
            <div className="section-header">
              <h2 className="section-title">Cómo se salda</h2>
              <span className="section-meta tabular">
                {selectedSplit.transfers.length}{' '}
                {selectedSplit.transfers.length === 1 ? 'transferencia' : 'transferencias'}
              </span>
            </div>
            <div className="transfer-list">
              {selectedSplit.transfers.map((tr) => (
                <div key={`${tr.fromId}-${tr.toId}`} className="transfer-row">
                  <div className="transfer-party">
                    <span className={`person-avatar avatar-c${tr.fromColorIndex}`}>
                      {getInitials(tr.fromName)}
                    </span>
                    <span>{tr.fromName}</span>
                    <ArrowRight size={15} className="transfer-arrow" />
                    <span>{tr.toName}</span>
                  </div>
                  <span className="transfer-amount tabular">{formatCLP(tr.amount)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </>
    )
  }

  // ========================================================================
  // HISTORY LIST VIEW
  // ========================================================================
  return (
    <>
      <div className="step-nav-bar">
        <button type="button" className="back-link" onClick={onBack}>
          <ArrowLeft size={17} />
          Volver
        </button>

        {splits.length > 0 && (
          <button
            type="button"
            className={`search-toggle-btn ${showSearch || searchQuery ? 'is-active' : ''}`}
            onClick={() => setShowSearch((prev) => !prev)}
            aria-label="Buscar en el historial"
            aria-expanded={showSearch}
          >
            <Search size={15} />
          </button>
        )}
      </div>

      <div className="page-intro">
        <h1 className="page-title">Historial de cuentas</h1>
        {splits.length > 0 && (
          <span className="section-meta tabular">
            {splits.length} {splits.length === 1 ? 'cuenta' : 'cuentas'}
          </span>
        )}
      </div>

      {showSearch && splits.length > 0 && (
        <div className="search-wrap">
          <Search size={15} className="search-icon" />
          <input
            type="text"
            className="field-input search-input"
            placeholder="Buscar por nombre, persona o producto…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            autoFocus
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear"
              onClick={() => setSearchQuery('')}
              aria-label="Limpiar búsqueda"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {filteredSplits.length === 0 ? (
        <section className="card empty-state">
          <CowMascot size={62} />
          <h2 className="empty-title">
            {splits.length === 0 ? 'Aún no tienes cuentas guardadas' : 'Sin resultados'}
          </h2>
          <p className="empty-desc">
            {splits.length === 0
              ? 'Cada vez que confirmes una boleta o evento con “Listo”, quedará guardada aquí para revisarla, editarla o volver a compartirla.'
              : 'Prueba buscando otro nombre o participante.'}
          </p>
        </section>
      ) : (
        <div className="debtor-cards-list" role="list" aria-label="Cuentas guardadas">
          {filteredSplits.map((split) => {
            const isEvento = split.kind === 'evento'
            const meta = isEvento
              ? `Evento · ${formatDateBadge(split.dateISO)} · ${split.people.length} pers.`
              : `Boleta · ${formatDateBadge(split.dateISO)} · ${split.people.length} pers.`

            return (
              <button
                key={split.id}
                type="button"
                className="debtor-person-card"
                role="listitem"
                onClick={() => onSelectId(split.id, 'push')}
              >
                <div className="person-share-identity" style={{ flex: 1 }}>
                  <span
                    className={`history-kind-icon ${isEvento ? 'is-evento' : 'is-boleta'}`}
                    aria-hidden="true"
                  >
                    {isEvento ? <CalendarRange size={16} /> : <ReceiptText size={16} />}
                  </span>
                  <div style={{ minWidth: 0, textAlign: 'left' }}>
                    <div className="person-share-name">{split.eventName}</div>
                    <div className="debtor-card-sub">{meta}</div>
                  </div>
                </div>
                <div className="debtor-card-right">
                  <span className="person-share-amount tabular">
                    {formatCLP(split.grandTotal)}
                  </span>
                  <ChevronRight size={17} className="debtor-chevron" />
                </div>
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}
