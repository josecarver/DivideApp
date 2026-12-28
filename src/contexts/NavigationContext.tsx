import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

export interface PushRouteOptions {
  /** Hash route reflected in the URL, e.g. "#split/historial" */
  route: string
  /** Human-readable label of the screen we are leaving or entering */
  label?: string
  /** Executed when navigating BACK out of this entry (popstate or goBack) */
  onLeaveBack: () => void
  /** Optional handler executed when navigating FORWARD back into this entry */
  onEnterForward?: () => void
}

interface StackEntry extends PushRouteOptions {
  id: number
}

interface HistoryNavState {
  __vaquitaNav: true
  entryId: number
  route: string
}

interface NavigationContextValue {
  /** Number of entries currently on the in-app history stack (1 = root) */
  depth: number
  /** True whenever there is a previous screen to return to via swipe or back */
  canGoBack: boolean
  /** Current active route hash */
  currentRoute: string
  /** Push a new screen onto the browser History API stack */
  pushRoute: (options: PushRouteOptions) => number
  /** Replace the hash/route of the current top entry without changing depth */
  replaceCurrentRoute: (route: string, label?: string) => void
  /**
   * Navigate back one screen through the History API so native back & trackpad stay in sync.
   * If already at depth 1, invokes optional fallback directly.
   */
  goBack: (fallback?: () => void) => void
  /**
   * Synchronize browser history after React already navigated back (e.g. saving an edit,
   * deleting the active detail item, or paying off a debtor's last debt).
   * Pops `count` entries silently without re-firing their `onLeaveBack` callbacks.
   */
  popSilently: (count?: number, replaceAfterPop?: { route: string; label?: string }) => void
}

const NavigationContext = createContext<NavigationContextValue | null>(null)

function isVaquitaState(state: unknown): state is HistoryNavState {
  return (
    typeof state === 'object' &&
    state !== null &&
    '__vaquitaNav' in state &&
    (state as HistoryNavState).__vaquitaNav === true &&
    typeof (state as HistoryNavState).entryId === 'number'
  )
}

function toHashUrl(route: string): string {
  const clean = route.startsWith('#') ? route : `#${route}`
  return `${window.location.pathname}${window.location.search}${clean}`
}

export function NavigationProvider({
  initialRoute = '#split',
  children,
}: {
  initialRoute?: string
  children: ReactNode
}) {
  const nextIdRef = useRef(1)
  const stackRef = useRef<StackEntry[]>([
    {
      id: 0,
      route: initialRoute,
      label: 'Inicio',
      onLeaveBack: () => {},
    },
  ])
  const forwardRef = useRef<StackEntry[]>([])
  const pendingReplaceRef = useRef<{ route: string; label?: string } | null>(null)

  const [depth, setDepth] = useState(1)
  const [currentRoute, setCurrentRoute] = useState(initialRoute)

  // Seed initial History API state cleanly on mount (preserving path & query for GitHub Pages)
  useEffect(() => {
    const initialState: HistoryNavState = {
      __vaquitaNav: true,
      entryId: 0,
      route: initialRoute,
    }
    try {
      window.history.replaceState(initialState, '', toHashUrl(initialRoute))
    } catch {
      // Ignore History API restrictions in sandboxed iframes
    }
  }, [initialRoute])

  // Listen for browser Back / Forward (Safari edge swipe, Mac trackpad swipe, browser buttons)
  useEffect(() => {
    function handlePopState(event: PopStateEvent) {
      const state = event.state
      const stack = stackRef.current

      // Apply any deferred replace requested by popSilently (e.g. Edit -> Merge into another Event)
      if (pendingReplaceRef.current) {
        const rep = pendingReplaceRef.current
        pendingReplaceRef.current = null
        const top = stack[stack.length - 1]
        if (top) {
          top.route = rep.route
          if (rep.label) top.label = rep.label
          try {
            window.history.replaceState(
              { __vaquitaNav: true, entryId: top.id, route: top.route } satisfies HistoryNavState,
              '',
              toHashUrl(top.route)
            )
          } catch {
            // Ignore
          }
          setCurrentRoute(top.route)
        }
        return
      }

      if (!isVaquitaState(state)) {
        // Landed on a pre-existing browser state before our root entry: unwind remaining stack
        while (stack.length > 1) {
          const popped = stack.pop()!
          forwardRef.current.push(popped)
          popped.onLeaveBack()
        }
        setDepth(stack.length)
        setCurrentRoute(stack[stack.length - 1]?.route ?? initialRoute)
        return
      }

      const targetId = state.entryId

      // 1. Check if targetId is already the current top (e.g. from popSilently) -> no-op
      if (stack[stack.length - 1]?.id === targetId) {
        setDepth(stack.length)
        setCurrentRoute(stack[stack.length - 1].route)
        return
      }

      // 2. Check if targetId is earlier in our stack -> navigating BACK
      const backIdx = stack.findIndex((entry) => entry.id === targetId)
      if (backIdx !== -1) {
        while (stack.length - 1 > backIdx) {
          const popped = stack.pop()!
          forwardRef.current.push(popped)
          popped.onLeaveBack()
        }
        setDepth(stack.length)
        setCurrentRoute(stack[stack.length - 1].route)
        return
      }

      // 3. Check if targetId is in our forward stack -> navigating FORWARD
      const fwdStack = forwardRef.current
      const fwdIdx = fwdStack.findIndex((entry) => entry.id === targetId)
      if (fwdIdx !== -1) {
        // Forward stack stores most recently popped at the end; unwind down to fwdIdx
        const stepsToReapply: StackEntry[] = []
        while (fwdStack.length > fwdIdx) {
          stepsToReapply.push(fwdStack.pop()!)
        }
        for (const entry of stepsToReapply) {
          stack.push(entry)
          entry.onEnterForward?.()
        }
        setDepth(stack.length)
        setCurrentRoute(stack[stack.length - 1].route)
      }
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [initialRoute])

  const pushRoute = useCallback((options: PushRouteOptions): number => {
    const id = nextIdRef.current++
    const entry: StackEntry = { ...options, id }
    stackRef.current.push(entry)
    // Pushing a new route clears forward history, matching browser semantics
    forwardRef.current = []

    const navState: HistoryNavState = {
      __vaquitaNav: true,
      entryId: id,
      route: options.route,
    }
    try {
      window.history.pushState(navState, '', toHashUrl(options.route))
    } catch {
      // Ignore in restricted environments
    }

    setDepth(stackRef.current.length)
    setCurrentRoute(options.route)
    return id
  }, [])

  const replaceCurrentRoute = useCallback((route: string, label?: string) => {
    const stack = stackRef.current
    const top = stack[stack.length - 1]
    if (!top) return
    top.route = route
    if (label !== undefined) top.label = label
    try {
      window.history.replaceState(
        { __vaquitaNav: true, entryId: top.id, route } satisfies HistoryNavState,
        '',
        toHashUrl(route)
      )
    } catch {
      // Ignore
    }
    setCurrentRoute(route)
  }, [])

  const goBack = useCallback((fallback?: () => void) => {
    if (stackRef.current.length > 1) {
      window.history.back()
    } else if (fallback) {
      fallback()
    }
  }, [])

  const popSilently = useCallback(
    (count = 1, replaceAfterPop?: { route: string; label?: string }) => {
      const stack = stackRef.current
      const actualCount = Math.min(Math.max(0, count), stack.length - 1)
      if (actualCount === 0) {
        if (replaceAfterPop) {
          replaceCurrentRoute(replaceAfterPop.route, replaceAfterPop.label)
        }
        return
      }
      for (let i = 0; i < actualCount; i++) {
        stack.pop()
      }
      forwardRef.current = []
      if (replaceAfterPop) {
        pendingReplaceRef.current = replaceAfterPop
      }
      setDepth(stack.length)
      setCurrentRoute(replaceAfterPop?.route ?? stack[stack.length - 1].route)
      try {
        window.history.go(-actualCount)
      } catch {
        // Ignore
      }
    },
    [replaceCurrentRoute]
  )

  const value = useMemo<NavigationContextValue>(
    () => ({
      depth,
      canGoBack: depth > 1,
      currentRoute,
      pushRoute,
      replaceCurrentRoute,
      goBack,
      popSilently,
    }),
    [depth, currentRoute, pushRoute, replaceCurrentRoute, goBack, popSilently]
  )

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>
}

export function useNavigation(): NavigationContextValue {
  const ctx = useContext(NavigationContext)
  if (!ctx) {
    throw new Error('useNavigation must be used inside a NavigationProvider')
  }
  return ctx
}
