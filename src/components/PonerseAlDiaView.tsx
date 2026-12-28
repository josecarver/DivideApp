import { useMemo, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  CreditCard,
  Search,
  Share2,
  X,
} from 'lucide-react'
import type { DebtorEntry, MyDebtEntry } from '../types/models'
import { formatCLP } from '../utils/currency'
import {
  buildSettleUpDirectory,
  buildSettleUpWhatsAppMessage,
  calculateSettleUp,
  matchSettleUpProfiles,
  type SettleUpPersonProfile,
} from '../utils/settleUp'
import { CowMascot } from './CowMascot'
import { ShareReceiptModal } from './ShareReceiptModal'

interface PonerseAlDiaViewProps {
  debtors: DebtorEntry[]
  myDebts: MyDebtEntry[]
  onBack: () => void
  onSettleAll: (params: {
    personName: string
    debtorIds: string[]
    myDebtIds: string[]
  }) => void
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

export function PonerseAlDiaView({
  debtors,
  myDebts,
  onBack,
  onSettleAll,
}: PonerseAlDiaViewProps) {
  const [nameInput, setNameInput] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null)
  const [pickedNormName, setPickedNormName] = useState<string | null>(null)
  const [includeCuotasOverride, setIncludeCuotasOverride] = useState<boolean | null>(null)
  const [showShareModal, setShowShareModal] = useState(false)

  const directory = useMemo(
    () => buildSettleUpDirectory(debtors, myDebts),
    [debtors, myDebts]
  )

  const liveSuggestions = useMemo(() => {
    const { candidates } = matchSettleUpProfiles(directory, nameInput)
    return candidates.slice(0, 8)
  }, [directory, nameInput])

  const resolved = useMemo<{
    profile: SettleUpPersonProfile | null
    ambiguous: SettleUpPersonProfile[]
    notFoundQuery: string | null
  }>(() => {
    if (pickedNormName) {
      const found = directory.find((p) => p.normName === pickedNormName) ?? null
      if (found) return { profile: found, ambiguous: [], notFoundQuery: null }
      return { profile: null, ambiguous: [], notFoundQuery: nameInput.trim() || null }
    }
    if (submittedQuery) {
      const { exact, candidates } = matchSettleUpProfiles(directory, submittedQuery)
      if (exact) return { profile: exact, ambiguous: [], notFoundQuery: null }
      if (candidates.length > 1) return { profile: null, ambiguous: candidates, notFoundQuery: null }
      return { profile: null, ambiguous: [], notFoundQuery: submittedQuery }
    }
    return { profile: null, ambiguous: [], notFoundQuery: null }
  }, [directory, pickedNormName, submittedQuery, nameInput])

  const activeProfile = resolved.profile

  // Default: exclude cuotas if person also has regular debts or I owe them; include if cuotas is the only debt
  const effectiveIncludeCuotas = useMemo(() => {
    if (!activeProfile) return false
    if (includeCuotasOverride !== null) return includeCuotasOverride
    return activeProfile.theyOweMeRegular === 0 && activeProfile.iOweThem === 0 && activeProfile.theyOweMeCuotas > 0
  }, [activeProfile, includeCuotasOverride])

  const calculation = useMemo(
    () => (activeProfile ? calculateSettleUp(activeProfile, effectiveIncludeCuotas) : null),
    [activeProfile, effectiveIncludeCuotas]
  )

  const whatsappText = useMemo(
    () => (calculation ? buildSettleUpWhatsAppMessage(calculation) : ''),
    [calculation]
  )

  function handleSelectProfile(profile: SettleUpPersonProfile) {
    setNameInput(profile.displayName)
    setPickedNormName(profile.normName)
    setSubmittedQuery(profile.displayName)
    setIncludeCuotasOverride(null)
  }

  function handleSubmitSearch(e: React.FormEvent) {
    e.preventDefault()
    const clean = nameInput.trim()
    if (!clean) return
    setPickedNormName(null)
    setIncludeCuotasOverride(null)
    setSubmittedQuery(clean)
  }

  function handleClearSelection() {
    setNameInput('')
    setPickedNormName(null)
    setSubmittedQuery(null)
    setIncludeCuotasOverride(null)
  }

  function handleConfirmSettleAll() {
    if (!calculation) return
    onSettleAll({
      personName: calculation.personName,
      debtorIds: calculation.includedDebtorEntries.map((d) => d.id),
      myDebtIds: calculation.myDebtEntries.map((m) => m.id),
    })
    handleClearSelection()
  }

  return (
    <>
      <div className="step-nav-bar">
        <button type="button" className="back-link" onClick={onBack}>
          <ArrowLeft size={17} />
          Mis deudas
        </button>
      </div>

      <div className="page-intro" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}>
        <h1 className="page-title">Ponerse al día</h1>
        <p className="kind-hint" style={{ margin: 0 }}>
          Ingresa el nombre de una persona para cruzar lo que te debe y lo que tú le debes.
        </p>
      </div>

      {/* Name Lookup Card */}
      <section className="card">
        <form className="input-row" onSubmit={handleSubmitSearch}>
          <div className="search-wrap" style={{ flex: 1 }}>
            <Search size={15} className="search-icon" />
            <input
              id="settle-up-name-input"
              type="text"
              className="field-input search-input"
              placeholder="Nombre de la persona…"
              value={nameInput}
              onChange={(e) => {
                setNameInput(e.target.value)
                setPickedNormName(null)
                setSubmittedQuery(null)
                setIncludeCuotasOverride(null)
              }}
              autoComplete="off"
            />
            {nameInput && (
              <button
                type="button"
                className="search-clear"
                onClick={handleClearSelection}
                aria-label="Limpiar nombre"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <button
            id="settle-up-check-btn"
            type="submit"
            className="btn btn-primary btn-sm"
            style={{ minHeight: 42, padding: '0 14px' }}
            disabled={!nameInput.trim()}
          >
            Calcular
          </button>
        </form>

        {/* Quick suggestions from Deudores + Mis deudas */}
        {!activeProfile && liveSuggestions.length > 0 && (
          <div className="settle-suggestions-wrap">
            <span className="expense-sub-label" style={{ margin: 0 }}>
              {nameInput.trim() ? 'Coincidencias' : 'Personas con cuentas pendientes'}
            </span>
            <div className="chips-wrap">
              {liveSuggestions.map((prof) => (
                <button
                  key={prof.normName}
                  type="button"
                  className={`quick-pill ${prof.hasBothSides ? 'is-crossed' : ''}`}
                  onClick={() => handleSelectProfile(prof)}
                >
                  <span
                    className={`person-avatar avatar-c${prof.colorIndex}`}
                    style={{ width: 18, height: 18, fontSize: '0.62rem' }}
                  >
                    {getInitials(prof.displayName)}
                  </span>
                  <span>{prof.displayName}</span>
                  {prof.hasBothSides && (
                    <ArrowLeftRight size={11} style={{ color: 'var(--accent-ink)' }} />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Multiple matches disambiguation */}
      {resolved.ambiguous.length > 1 && (
        <section className="card">
          <div className="section-title">¿Con quién quieres ponerte al día?</div>
          <div className="debtor-cards-list">
            {resolved.ambiguous.map((prof) => (
              <button
                key={prof.normName}
                type="button"
                className="debtor-person-card"
                onClick={() => handleSelectProfile(prof)}
              >
                <div className="person-share-identity" style={{ flex: 1 }}>
                  <span className={`person-avatar avatar-c${prof.colorIndex}`}>
                    {getInitials(prof.displayName)}
                  </span>
                  <div style={{ textAlign: 'left', minWidth: 0 }}>
                    <div className="person-share-name">{prof.displayName}</div>
                    <div className="debtor-card-sub tabular">
                      {prof.theyOweMeRegular + prof.theyOweMeCuotas > 0
                        ? `Te debe ${formatCLP(prof.theyOweMeRegular + prof.theyOweMeCuotas)}`
                        : 'No te debe'}
                      {' · '}
                      {prof.iOweThem > 0 ? `Le debes ${formatCLP(prof.iOweThem)}` : 'No le debes'}
                    </div>
                  </div>
                </div>
                <ArrowLeftRight size={15} style={{ color: 'var(--accent-ink)', flexShrink: 0 }} />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* No pending debts found for entered name */}
      {resolved.notFoundQuery && (
        <section className="card empty-state">
          <CowMascot size={66} variant="rain" />
          <h2 className="empty-title">Al día con {resolved.notFoundQuery}</h2>
          <p className="empty-desc">
            No encontramos deudas pendientes con “{resolved.notFoundQuery}” ni en{' '}
            <strong>Deudores</strong> ni en <strong>Mis deudas</strong>.
          </p>
        </section>
      )}

      {/* Empty state when there are zero pending debts in the whole app */}
      {!activeProfile && !resolved.notFoundQuery && directory.length === 0 && (
        <section className="card empty-state">
          <CowMascot size={68} variant="rain" />
          <h2 className="empty-title">No hay cuentas por cruzar</h2>
          <p className="empty-desc">
            Cuando tengas registros pendientes en <strong>Deudores</strong> o{' '}
            <strong>Mis deudas</strong>, aquí podrás cruzar los montos y ver quién debe pagar a
            quién.
          </p>
        </section>
      )}

      {/* Cross-Settlement Result */}
      {activeProfile && calculation && (
        <>
          <section
            className={`hero-summary settle-verdict-card ${
              calculation.direction === 'they_pay_me'
                ? 'is-credit'
                : calculation.direction === 'i_pay_them'
                  ? 'is-debt'
                  : 'is-even'
            }`}
          >
            <div className="settle-verdict-top">
              <div className="person-share-identity" style={{ minWidth: 0, flex: 1 }}>
                <span
                  className={`person-avatar person-avatar-lg avatar-c${calculation.colorIndex}`}
                >
                  {getInitials(calculation.personName)}
                </span>
                <div style={{ minWidth: 0 }}>
                  <span className="settle-verdict-tag">
                    {calculation.direction === 'they_pay_me'
                      ? `${calculation.personName} te debe pagar`
                      : calculation.direction === 'i_pay_them'
                        ? `Tú le debes pagar a ${calculation.personName}`
                        : '¡Quedan a mano!'}
                  </span>
                  <div className="settle-verdict-amount tabular">
                    {calculation.direction === 'even' ? '$0' : formatCLP(calculation.absNet)}
                  </div>
                </div>
              </div>
            </div>

            {/* Compact equation summary */}
            <div className="settle-equation-grid tabular">
              <div className="settle-eq-cell">
                <span className="settle-eq-label">
                  <ArrowDownLeft size={12} />
                  Te debe
                </span>
                <span className="settle-eq-val is-credit">{formatCLP(calculation.theyOweMe)}</span>
              </div>
              <span className="settle-eq-op">−</span>
              <div className="settle-eq-cell">
                <span className="settle-eq-label">
                  <ArrowUpRight size={12} />
                  Le debes
                </span>
                <span className="settle-eq-val is-debt">{formatCLP(calculation.iOweThem)}</span>
              </div>
              <span className="settle-eq-op">=</span>
              <div className="settle-eq-cell">
                <span className="settle-eq-label">Saldo</span>
                <span className="settle-eq-val">{formatCLP(calculation.absNet)}</span>
              </div>
            </div>

            {/* Optional cuotas toggle when person has pending cuotas in Deudores */}
            {activeProfile.theyOweMeCuotas > 0 && (
              <button
                type="button"
                className={`settle-cuotas-pill ${effectiveIncludeCuotas ? 'is-on' : ''}`}
                onClick={() => setIncludeCuotasOverride(!effectiveIncludeCuotas)}
              >
                <CreditCard size={13} />
                <span className="tabular">
                  {effectiveIncludeCuotas ? 'Incluyendo' : 'Incluir'} compras en cuotas (
                  {formatCLP(activeProfile.theyOweMeCuotas)})
                </span>
                {effectiveIncludeCuotas && <Check size={13} strokeWidth={2.8} />}
              </button>
            )}

            <div className="action-pair" style={{ marginTop: 6, gap: 8 }}>
              <button
                id="settle-up-share-btn"
                type="button"
                className="btn btn-whatsapp btn-sm"
                style={{ minHeight: 36, fontSize: '0.81rem' }}
                onClick={() => setShowShareModal(true)}
              >
                <Share2 size={13} />
                Compartir
              </button>
              <button
                id="settle-up-mark-paid-btn"
                type="button"
                className="btn btn-primary btn-sm"
                style={{ minHeight: 36, fontSize: '0.81rem' }}
                onClick={handleConfirmSettleAll}
              >
                <CheckCircle2 size={13} />
                Saldar cuentas
              </button>
            </div>
          </section>

          {/* Breakdown: What they owe me (Deudores) */}
          <section className="card">
            <div className="section-header">
              <h2 className="section-title">Te debe ({calculation.personName})</h2>
              <span className="section-meta tabular" style={{ fontWeight: 750 }}>
                {formatCLP(calculation.theyOweMe)}
              </span>
            </div>
            {calculation.includedDebtorEntries.length === 0 ? (
              <p className="payer-hint" style={{ margin: 0 }}>
                {calculation.theyOweMeCuotasExcluded > 0
                  ? `Solo tiene ${formatCLP(calculation.theyOweMeCuotasExcluded)} en cuotas aparte.`
                  : 'No tiene deudas pendientes contigo.'}
              </p>
            ) : (
              <div className="settle-lines">
                {calculation.includedDebtorEntries.map((d) => {
                  const rem = Math.max(0, d.amount - d.paidAmount)
                  return (
                    <div key={d.id} className="settle-line">
                      <div style={{ minWidth: 0 }}>
                        <div className="settle-line-title">{d.eventName}</div>
                        <div className="settle-line-sub">{formatDateBadge(d.dateISO)}</div>
                      </div>
                      <span className="settle-line-amt tabular">{formatCLP(rem)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Breakdown: What I owe them (Mis deudas) */}
          <section className="card">
            <div className="section-header">
              <h2 className="section-title">Le debes tú</h2>
              <span className="section-meta tabular" style={{ fontWeight: 750 }}>
                {formatCLP(calculation.iOweThem)}
              </span>
            </div>
            {calculation.myDebtEntries.length === 0 ? (
              <p className="payer-hint" style={{ margin: 0 }}>
                No tienes deudas pendientes con {calculation.personName}.
              </p>
            ) : (
              <div className="settle-lines">
                {calculation.myDebtEntries.map((m) => {
                  const rem = Math.max(0, m.amount - m.paidAmount)
                  return (
                    <div key={m.id} className="settle-line">
                      <div style={{ minWidth: 0 }}>
                        <div className="settle-line-title">{m.eventName}</div>
                        <div className="settle-line-sub">{formatDateBadge(m.dateISO)}</div>
                      </div>
                      <span className="settle-line-amt tabular">{formatCLP(rem)}</span>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {showShareModal && (
            <ShareReceiptModal
              title={`Ponerse al día · ${calculation.personName}`}
              payload={{
                kind: 'settle-up',
                calculation,
                isPaid: calculation.direction === 'even',
              }}
              whatsappText={whatsappText}
              onClose={() => setShowShareModal(false)}
            />
          )}
        </>
      )}
    </>
  )
}
