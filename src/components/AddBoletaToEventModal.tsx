import { useState } from 'react'
import { CalendarRange, Plus } from 'lucide-react'
import type { SavedSplit } from '../types/models'
import { formatCLP } from '../utils/currency'

interface AddBoletaToEventModalProps {
  boletaName: string
  boletaTotal: number
  activeEvents: SavedSplit[]
  closedEventsCount: number
  onClose: () => void
  onSelectEvent: (eventId: string) => void
  onCreateEvent: (newEventName: string) => void
}

export function AddBoletaToEventModal({
  boletaName,
  boletaTotal,
  activeEvents,
  closedEventsCount,
  onClose,
  onSelectEvent,
  onCreateEvent,
}: AddBoletaToEventModalProps) {
  const [newEventNameDraft, setNewEventNameDraft] = useState('')

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sumar boleta a un evento"
      onClick={onClose}
    >
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="section-title">Sumar a un evento</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Cerrar
          </button>
        </div>

        <div className="bank-modal-form">
          <div className="merge-event-summary">
            <div className="merge-event-summary-top">
              <span>{boletaName.trim() || 'Boleta'}</span>
              <span className="tabular">{formatCLP(boletaTotal)}</span>
            </div>
            <span className="payer-hint" style={{ margin: 0 }}>
              Mantiene lo que consumió cada persona y se integra al balance del evento sin duplicar
              deudas.
            </span>
          </div>

          {activeEvents.length > 0 ? (
            <>
              <span className="expense-sub-label">Eventos activos</span>
              <div className="merge-event-list">
                {activeEvents.map((ev) => {
                  const expCount = (ev.eventExpenses ?? []).length
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      className="merge-event-option"
                      onClick={() => onSelectEvent(ev.id)}
                    >
                      <div className="person-share-identity" style={{ flex: 1, minWidth: 0 }}>
                        <span className="history-kind-icon is-evento" aria-hidden="true">
                          <CalendarRange size={15} />
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div className="person-share-name">{ev.eventName}</div>
                          <div className="debtor-card-sub tabular">
                            {expCount} {expCount === 1 ? 'compra' : 'compras'} · {ev.people.length}{' '}
                            pers.
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <span className="tabular" style={{ fontWeight: 750, fontSize: '0.9rem' }}>
                          {formatCLP(ev.grandTotal)}
                        </span>
                        <Plus size={15} style={{ color: 'var(--accent-ink)' }} />
                      </div>
                    </button>
                  )
                })}
              </div>
            </>
          ) : (
            <p className="payer-hint" style={{ margin: 0 }}>
              {closedEventsCount > 0
                ? 'No tienes eventos activos. Los eventos anteriores ya están cerrados porque todos pagaron.'
                : 'Aún no tienes eventos activos. Puedes crear uno nuevo abajo.'}
            </p>
          )}

          <div className="merge-divider">o crear uno nuevo</div>

          <form
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault()
              if (!newEventNameDraft.trim()) return
              onCreateEvent(newEventNameDraft.trim())
            }}
          >
            <input
              id="new-event-merge-name"
              type="text"
              className="field-input"
              placeholder="Nombre del nuevo evento (ej: Asado sábado, Viaje…)"
              value={newEventNameDraft}
              onChange={(e) => setNewEventNameDraft(e.target.value)}
              autoComplete="off"
            />
            <button
              id="confirm-create-merge-event-btn"
              type="submit"
              className="btn btn-primary btn-block"
              disabled={!newEventNameDraft.trim()}
            >
              <Plus size={16} />
              Crear evento y sumar
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
