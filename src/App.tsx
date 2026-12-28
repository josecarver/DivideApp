import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, Moon, ReceiptText, Sun, UserCheck, Wallet } from 'lucide-react'
import { CowMascot } from './components/CowMascot'
import { DeudoresView } from './components/DeudoresView'
import { DividirCuentasView } from './components/DividirCuentasView'
import { MisDeudasView } from './components/MisDeudasView'
import { NavigationProvider, useNavigation } from './contexts/NavigationContext'
import { useSwipeBack } from './hooks/useSwipeBack'
import { storageService } from './services/storage'
import type { DebtorEntry, MyDebtEntry, SavedSplit, TabId, ThemeMode } from './types/models'
import { isEventActive, mergeBoletaIntoEvent } from './utils/eventMerge'

const APP_VERSION = '1.11'

export type PersonSelectionMode = 'push' | 'back' | 'silentPop' | 'replace'

function AppContent() {
  const nav = useNavigation()
  const [activeTab, setActiveTab] = useState<TabId>('debtors')
  const [selectedDebtorKey, setSelectedDebtorKey] = useState<string | null>(null)
  const [selectedMyDebtKey, setSelectedMyDebtKey] = useState<string | null>(null)
  const [showSettleUp, setShowSettleUp] = useState(false)
  const [theme, setTheme] = useState<ThemeMode>(() => storageService.getTheme())
  const [themeExpanded, setThemeExpanded] = useState(true)
  const [debtors, setDebtors] = useState<DebtorEntry[]>(() => storageService.getDebtors())
  const [myDebts, setMyDebts] = useState<MyDebtEntry[]>(() => storageService.getMyDebts())
  const [savedSplits, setSavedSplits] = useState<SavedSplit[]>(() => storageService.getSplits())
  const retractTimerRef = useRef<number | null>(null)

  const swipeStageRef = useRef<HTMLElement | null>(null)
  const swipeBackdropRef = useRef<HTMLDivElement | null>(null)
  const swipeIndicatorRef = useRef<HTMLDivElement | null>(null)

  useSwipeBack({
    stageRef: swipeStageRef,
    backdropRef: swipeBackdropRef,
    indicatorRef: swipeIndicatorRef,
    enabled: nav.canGoBack,
    onBack: () => nav.goBack(),
    edgeExclusionPx: 25,
    minDistancePx: 60,
  })

  useEffect(() => {
    retractTimerRef.current = window.setTimeout(() => {
      setThemeExpanded(false)
    }, 2600)
    return () => {
      if (retractTimerRef.current !== null) {
        window.clearTimeout(retractTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    storageService.setTheme(theme)

    const metaTheme = document.getElementById('meta-theme-color')
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0B0E11' : '#F5F5F2')
    }
    const metaApple = document.getElementById('meta-apple-status')
    if (metaApple) {
      metaApple.setAttribute('content', theme === 'dark' ? 'black-translucent' : 'default')
    }
  }, [theme])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [activeTab])

  function handleNavigateTab(nextTab: TabId) {
    if (nextTab === activeTab) {
      // Tapping the active tab pops back to the tab root if viewing a sub-screen (iOS tab convention)
      if (nextTab === 'debtors' && selectedDebtorKey) {
        nav.goBack(() => setSelectedDebtorKey(null))
      } else if (nextTab === 'my-debts' && showSettleUp) {
        nav.goBack(() => setShowSettleUp(false))
      } else if (nextTab === 'my-debts' && selectedMyDebtKey) {
        nav.goBack(() => setSelectedMyDebtKey(null))
      }
      return
    }

    const prevTab = activeTab
    setActiveTab(nextTab)
    nav.pushRoute({
      route: `#${nextTab}`,
      label: nextTab === 'split' ? 'Dividir' : nextTab === 'debtors' ? 'Deudores' : 'Mis deudas',
      onLeaveBack: () => setActiveTab(prevTab),
      onEnterForward: () => setActiveTab(nextTab),
    })
  }

  function handleOpenSettleUp() {
    setShowSettleUp(true)
    nav.pushRoute({
      route: '#my-debts/ponerse-al-dia',
      label: 'Ponerse al día',
      onLeaveBack: () => setShowSettleUp(false),
      onEnterForward: () => setShowSettleUp(true),
    })
  }

  function handleCloseSettleUp() {
    nav.goBack(() => setShowSettleUp(false))
  }

  function handleSelectDebtorKey(key: string | null, mode: PersonSelectionMode = 'push') {
    if (mode === 'back') {
      nav.goBack(() => setSelectedDebtorKey(null))
      return
    }
    if (mode === 'silentPop') {
      setSelectedDebtorKey(null)
      nav.popSilently(1)
      return
    }
    if (mode === 'replace') {
      setSelectedDebtorKey(key)
      if (key) {
        nav.replaceCurrentRoute(`#debtors/${encodeURIComponent(key)}`)
      }
      return
    }
    if (key) {
      setSelectedDebtorKey(key)
      nav.pushRoute({
        route: `#debtors/${encodeURIComponent(key)}`,
        label: 'Deudor',
        onLeaveBack: () => setSelectedDebtorKey(null),
        onEnterForward: () => setSelectedDebtorKey(key),
      })
    } else {
      setSelectedDebtorKey(null)
    }
  }

  function handleSelectMyDebtKey(key: string | null, mode: PersonSelectionMode = 'push') {
    if (mode === 'back') {
      nav.goBack(() => setSelectedMyDebtKey(null))
      return
    }
    if (mode === 'silentPop') {
      setSelectedMyDebtKey(null)
      nav.popSilently(1)
      return
    }
    if (mode === 'replace') {
      setSelectedMyDebtKey(key)
      if (key) {
        nav.replaceCurrentRoute(`#my-debts/${encodeURIComponent(key)}`)
      }
      return
    }
    if (key) {
      setSelectedMyDebtKey(key)
      nav.pushRoute({
        route: `#my-debts/${encodeURIComponent(key)}`,
        label: 'Acreedor',
        onLeaveBack: () => setSelectedMyDebtKey(null),
        onEnterForward: () => setSelectedMyDebtKey(key),
      })
    } else {
      setSelectedMyDebtKey(null)
    }
  }

  function handleToggleTheme() {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
    setThemeExpanded(true)
    if (retractTimerRef.current !== null) {
      window.clearTimeout(retractTimerRef.current)
    }
    retractTimerRef.current = window.setTimeout(() => {
      setThemeExpanded(false)
    }, 1500)
  }

  async function handleForceCheckUpdate() {
    try {
      if ('caches' in window) {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations()
        await Promise.all(regs.map((r) => r.update()))
      }
    } catch {
      // Ignore cache clear errors
    }
    window.location.reload()
  }

  function handleSplitConfirmed(split: SavedSplit) {
    const updatedSplits = storageService.saveSplit(split)
    const updatedDebtors = storageService.addDebtorsFromSplit(split)
    const updatedMyDebts = storageService.addMyDebtsFromSplit(split)
    setSavedSplits(updatedSplits)
    setDebtors(updatedDebtors)
    setMyDebts(updatedMyDebts)
  }

  function handleDeleteSplit(splitId: string) {
    const updatedSplits = storageService.deleteSplit(splitId)
    setSavedSplits(updatedSplits)
  }

  function handleMergeBoletaToEvent(params: {
    boleta: SavedSplit
    targetEventId?: string | null
    newEventName?: string
  }): SavedSplit {
    const targetEvent = params.targetEventId
      ? savedSplits.find((s) => s.id === params.targetEventId && s.kind === 'evento') ?? null
      : null

    const mergedEvent = mergeBoletaIntoEvent({
      boleta: params.boleta,
      targetEvent,
      newEventName: params.newEventName,
    })

    // Remove the standalone Boleta & its standalone debts so nothing is double-counted
    storageService.deleteSplit(params.boleta.id)
    storageService.removeDebtsForSplit(params.boleta.id)

    // Save the updated/new Event and refresh consolidated debtors & myDebts
    const updatedSplits = storageService.saveSplit(mergedEvent)
    const updatedDebtors = storageService.addDebtorsFromSplit(mergedEvent)
    const updatedMyDebts = storageService.addMyDebtsFromSplit(mergedEvent)

    setSavedSplits(updatedSplits)
    setDebtors(updatedDebtors)
    setMyDebts(updatedMyDebts)
    return mergedEvent
  }

  function handleDebtorsChange(next: DebtorEntry[]) {
    storageService.saveDebtors(next)
    setDebtors(next)
  }

  function handleMyDebtsChange(next: MyDebtEntry[]) {
    storageService.saveMyDebts(next)
    setMyDebts(next)
  }

  const allEvents = savedSplits.filter((s) => s.kind === 'evento')
  const activeEvents = allEvents.filter((s) => isEventActive(s, debtors, myDebts))
  const closedEventsCount = allEvents.length - activeEvents.length

  const pendingDebtorsCount = new Set(
    debtors.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0).map((d) => d.personKey)
  ).size

  const pendingMyDebtsCount = new Set(
    myDebts.filter((d) => d.status !== 'paid' && d.amount - d.paidAmount > 0).map((d) => d.personKey)
  ).size

  return (
    <div className="app-viewport">
      <div className="app-shell">
        <header className="app-header">
          <div className="brand-lockup">
            <CowMascot size={48} />
            <div className="brand-title-wrap">
              <div className="brand-name-row">
                <span className="brand-name">VaquitaApp</span>
                <button
                  type="button"
                  className="brand-version tabular"
                  onClick={handleForceCheckUpdate}
                  title="Toca para buscar actualizaciones"
                  aria-label={`Versión ${APP_VERSION}. Toca para actualizar`}
                >
                  {APP_VERSION}
                </button>
              </div>
              <span className="brand-tagline">Cuentas claras conservan la... ¿?</span>
            </div>
          </div>

          <button
            id="theme-toggle-btn"
            type="button"
            className={`theme-toggle ${themeExpanded ? '' : 'is-collapsed'}`}
            onClick={handleToggleTheme}
            aria-label={theme === 'light' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
            title={theme === 'light' ? 'Modo oscuro' : 'Modo claro'}
          >
            {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            <span className="theme-toggle-label">
              {theme === 'light' ? 'Oscuro' : 'Claro'}
            </span>
          </button>
        </header>

        {/* Subtle depth backdrop & edge chevron visible only while dragging swipe-back */}
        <div ref={swipeBackdropRef} className="swipe-back-backdrop" aria-hidden="true" />
        <div ref={swipeIndicatorRef} className="swipe-back-indicator" aria-hidden="true">
          <ChevronLeft size={20} strokeWidth={2.5} />
        </div>

        <main ref={swipeStageRef} className="app-main swipe-stage">
          <div style={{ display: activeTab === 'split' ? 'contents' : 'none' }}>
            <DividirCuentasView
              savedSplits={savedSplits}
              activeEvents={activeEvents}
              closedEventsCount={closedEventsCount}
              onSplitConfirmed={handleSplitConfirmed}
              onDeleteSplit={handleDeleteSplit}
              onMergeBoletaToEvent={handleMergeBoletaToEvent}
              onGoToDebtors={() => handleNavigateTab('debtors')}
              onGoToMyDebts={() => handleNavigateTab('my-debts')}
            />
          </div>
          {activeTab === 'debtors' && (
            <DeudoresView
              debtors={debtors}
              selectedPersonKey={selectedDebtorKey}
              onSelectPersonKey={handleSelectDebtorKey}
              onDebtorsChange={handleDebtorsChange}
            />
          )}
          {activeTab === 'my-debts' && (
            <MisDeudasView
              myDebts={myDebts}
              debtors={debtors}
              selectedPersonKey={selectedMyDebtKey}
              onSelectPersonKey={handleSelectMyDebtKey}
              onMyDebtsChange={handleMyDebtsChange}
              onDebtorsChange={handleDebtorsChange}
              showSettleUp={showSettleUp}
              onOpenSettleUp={handleOpenSettleUp}
              onCloseSettleUp={handleCloseSettleUp}
            />
          )}
        </main>

        <nav className="app-tabbar" aria-label="Menú principal">
          <button
            id="tab-split"
            type="button"
            className={`tab-btn ${activeTab === 'split' ? 'is-active' : ''}`}
            onClick={() => handleNavigateTab('split')}
            aria-current={activeTab === 'split' ? 'page' : undefined}
          >
            <ReceiptText size={21} strokeWidth={activeTab === 'split' ? 2.3 : 1.9} />
            <span className="tab-label">Dividir cuentas</span>
          </button>

          <button
            id="tab-debtors"
            type="button"
            className={`tab-btn ${activeTab === 'debtors' ? 'is-active' : ''}`}
            onClick={() => handleNavigateTab('debtors')}
            aria-current={activeTab === 'debtors' ? 'page' : undefined}
          >
            <UserCheck size={21} strokeWidth={activeTab === 'debtors' ? 2.3 : 1.9} />
            <span className="tab-label">Deudores</span>
            {pendingDebtorsCount > 0 && (
              <span className="tab-badge tabular">{pendingDebtorsCount}</span>
            )}
          </button>

          <button
            id="tab-my-debts"
            type="button"
            className={`tab-btn ${activeTab === 'my-debts' ? 'is-active' : ''}`}
            onClick={() => handleNavigateTab('my-debts')}
            aria-current={activeTab === 'my-debts' ? 'page' : undefined}
          >
            <Wallet size={21} strokeWidth={activeTab === 'my-debts' ? 2.3 : 1.9} />
            <span className="tab-label">Mis deudas</span>
            {pendingMyDebtsCount > 0 && (
              <span className="tab-badge is-debt tabular">{pendingMyDebtsCount}</span>
            )}
          </button>
        </nav>
      </div>
    </div>
  )
}

export function App() {
  return (
    <NavigationProvider initialRoute="#debtors">
      <AppContent />
    </NavigationProvider>
  )
}

export default App


