import { useEffect, useRef, type RefObject } from 'react'

export interface SwipeBackOptions {
  /** Element whose horizontal transform follows the finger during swipe */
  stageRef: RefObject<HTMLElement | null>
  /** Optional subtle dim backdrop behind the sliding surface */
  backdropRef?: RefObject<HTMLElement | null>
  /** Optional floating iOS-style left-edge chevron indicator */
  indicatorRef?: RefObject<HTMLElement | null>
  /** Whether a previous screen exists to swipe back to */
  enabled: boolean
  /** Callback invoked when the swipe completes past the threshold */
  onBack: () => void
  /** Left-edge exclusion zone in px to avoid conflicting with Safari/iOS native edge swipe */
  edgeExclusionPx?: number
  /** Minimum horizontal travel in px required to trigger back navigation */
  minDistancePx?: number
}

/**
 * Pure helper exported for unit testing: determines whether a swipe gesture should
 * avoid hijacking an element (text inputs, sliders, carousels, horizontal scrollers, modals).
 */
export function shouldIgnoreSwipeTarget(target: EventTarget | null, boundary?: HTMLElement | null): boolean {
  if (!(target instanceof Element)) return false

  // Never swipe behind an open modal/lightbox
  if (typeof document !== 'undefined' && document.querySelector('.modal-backdrop')) {
    return true
  }

  let el: Element | null = target
  while (el && el !== boundary) {
    const tag = el.tagName
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      el.getAttribute('contenteditable') === 'true' ||
      el.getAttribute('role') === 'slider' ||
      el.getAttribute('data-no-swipe') === 'true'
    ) {
      return true
    }

    if (typeof window !== 'undefined' && el instanceof HTMLElement) {
      const style = window.getComputedStyle(el)
      const ox = style.overflowX
      const hasHorizontalScroll =
        (ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 2
      if (hasHorizontalScroll) {
        return true
      }
    }

    el = el.parentElement
  }

  return false
}

/**
 * Pure helper exported for unit testing: classifies gesture intent after deadzone.
 * Ensures horizontal travel is clearly greater than vertical travel (prevents scroll conflicts).
 */
export function classifySwipeDirection(
  dx: number,
  dy: number,
  deadzonePx = 10
): 'undecided' | 'swiping' | 'cancelled' {
  const absX = Math.abs(dx)
  const absY = Math.abs(dy)
  if (absX < deadzonePx && absY < deadzonePx) return 'undecided'
  if (dx <= 0) return 'cancelled'
  // Require horizontal movement to be at least 1.45x vertical movement (~34 deg cone)
  if (absX < absY * 1.45) return 'cancelled'
  return 'swiping'
}

/**
 * Pure helper exported for unit testing: decides whether release should commit back navigation.
 */
export function shouldCommitSwipeBack(params: {
  dx: number
  velocityPxPerMs: number
  containerWidth: number
  minDistancePx?: number
}): boolean {
  const { dx, velocityPxPerMs, containerWidth, minDistancePx = 60 } = params
  if (dx < minDistancePx) return false
  const dragThreshold = Math.max(minDistancePx, Math.min(115, containerWidth * 0.24))
  return dx >= dragThreshold || velocityPxPerMs >= 0.35
}

const DEADZONE_PX = 10

export function useSwipeBack({
  stageRef,
  backdropRef,
  indicatorRef,
  enabled,
  onBack,
  edgeExclusionPx = 25,
  minDistancePx = 60,
}: SwipeBackOptions) {
  const enabledRef = useRef(enabled)
  const onBackRef = useRef(onBack)

  useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])

  useEffect(() => {
    onBackRef.current = onBack
  }, [onBack])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return

    let mode: 'idle' | 'undecided' | 'swiping' | 'cancelled' = 'idle'
    let startX = 0
    let startY = 0
    let startTime = 0
    let lastX = 0
    let lastTime = 0
    let velocity = 0
    let animatingOut = false
    let cleanupTimer: number | null = null

    function clearVisualStyles() {
      if (!stage) return
      stage.style.transition = ''
      stage.style.transform = ''
      stage.style.boxShadow = ''
      stage.style.willChange = ''
      stage.classList.remove('is-swiping-back')

      const backdrop = backdropRef?.current
      if (backdrop) {
        backdrop.style.transition = ''
        backdrop.style.opacity = '0'
        backdrop.style.pointerEvents = 'none'
      }

      const indicator = indicatorRef?.current
      if (indicator) {
        indicator.style.transition = ''
        indicator.style.opacity = '0'
        indicator.style.transform = 'translate3d(-18px, -50%, 0) scale(0.86)'
        indicator.classList.remove('is-ready')
      }
    }

    function applyDragVisuals(dx: number) {
      if (!stage) return
      const width = stage.clientWidth || window.innerWidth || 390
      const offset = Math.max(0, dx - DEADZONE_PX)
      const progress = Math.min(1, offset / width)
      const isReady = shouldCommitSwipeBack({
        dx,
        velocityPxPerMs: Math.max(0, velocity),
        containerWidth: width,
        minDistancePx,
      })

      stage.style.transition = 'none'
      stage.style.willChange = 'transform'
      stage.style.transform = `translate3d(${offset}px, 0, 0)`
      stage.style.boxShadow = `-10px 0 28px rgba(0, 0, 0, ${(0.18 * (1 - progress * 0.55)).toFixed(3)})`
      stage.classList.add('is-swiping-back')

      const backdrop = backdropRef?.current
      if (backdrop) {
        backdrop.style.transition = 'none'
        backdrop.style.opacity = `${(0.14 * (1 - progress * 0.8)).toFixed(3)}`
      }

      const indicator = indicatorRef?.current
      if (indicator) {
        const indProgress = Math.min(1, offset / Math.max(minDistancePx, 75))
        const tx = -18 + indProgress * 28
        const scale = 0.86 + indProgress * 0.16
        indicator.style.transition = 'none'
        indicator.style.opacity = `${Math.min(1, indProgress * 1.15).toFixed(3)}`
        indicator.style.transform = `translate3d(${tx.toFixed(1)}px, -50%, 0) scale(${scale.toFixed(3)})`
        indicator.classList.toggle('is-ready', isReady)
      }
    }

    function handleTouchStart(e: TouchEvent) {
      if (animatingOut) return
      if (!enabledRef.current) return
      if (e.touches.length !== 1) {
        mode = 'cancelled'
        return
      }

      const touch = e.touches[0]
      // Ignore touches starting inside the first 25px from the left edge so Safari/iOS native edge swipe works without double-back
      if (touch.clientX <= edgeExclusionPx) {
        mode = 'cancelled'
        return
      }

      if (shouldIgnoreSwipeTarget(e.target, stage)) {
        mode = 'cancelled'
        return
      }

      if (cleanupTimer !== null) {
        window.clearTimeout(cleanupTimer)
        cleanupTimer = null
        clearVisualStyles()
      }

      mode = 'undecided'
      startX = touch.clientX
      startY = touch.clientY
      lastX = touch.clientX
      startTime = e.timeStamp || performance.now()
      lastTime = startTime
      velocity = 0
    }

    function handleTouchMove(e: TouchEvent) {
      if (mode === 'idle' || mode === 'cancelled' || animatingOut) return
      if (e.touches.length !== 1) {
        if (mode === 'swiping') finishSwipe(0)
        mode = 'cancelled'
        return
      }

      const touch = e.touches[0]
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY

      if (mode === 'undecided') {
        const decision = classifySwipeDirection(dx, dy, DEADZONE_PX)
        if (decision === 'undecided') return
        if (decision === 'cancelled') {
          mode = 'cancelled'
          return
        }
        mode = 'swiping'
      }

      // Locked into horizontal swipe-back: prevent vertical scroll jitter while dragging
      if (e.cancelable) {
        e.preventDefault()
      }

      const now = e.timeStamp || performance.now()
      const dt = now - lastTime
      if (dt > 0) {
        const instantV = (touch.clientX - lastX) / dt
        velocity = velocity * 0.4 + instantV * 0.6
        lastX = touch.clientX
        lastTime = now
      }

      applyDragVisuals(dx)
    }

    function finishSwipe(finalDx: number) {
      if (!stage) return
      const width = stage.clientWidth || window.innerWidth || 390
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

      const totalElapsed = Math.max(1, (performance.now() - startTime))
      const avgVelocity = finalDx / totalElapsed
      const effectiveVelocity = Math.max(velocity, avgVelocity)

      const commit = shouldCommitSwipeBack({
        dx: finalDx,
        velocityPxPerMs: effectiveVelocity,
        containerWidth: width,
        minDistancePx,
      })

      const backdrop = backdropRef?.current
      const indicator = indicatorRef?.current

      if (commit) {
        animatingOut = true
        if (reducedMotion) {
          clearVisualStyles()
          animatingOut = false
          onBackRef.current()
          return
        }

        stage.style.transition = 'transform 195ms cubic-bezier(0.22, 1, 0.36, 1), opacity 195ms ease'
        stage.style.transform = `translate3d(${Math.round(width)}px, 0, 0)`
        stage.style.opacity = '0.92'

        if (backdrop) {
          backdrop.style.transition = 'opacity 180ms ease'
          backdrop.style.opacity = '0'
        }
        if (indicator) {
          indicator.style.transition = 'opacity 140ms ease, transform 160ms ease'
          indicator.style.opacity = '0'
        }

        cleanupTimer = window.setTimeout(() => {
          cleanupTimer = null
          stage.style.opacity = ''
          clearVisualStyles()
          animatingOut = false
          onBackRef.current()
        }, 195)
      } else {
        // Smooth spring-back when threshold wasn't reached
        stage.style.transition = reducedMotion
          ? 'none'
          : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease'
        stage.style.transform = 'translate3d(0, 0, 0)'
        stage.style.boxShadow = '-10px 0 28px rgba(0, 0, 0, 0)'

        if (backdrop) {
          backdrop.style.transition = reducedMotion ? 'none' : 'opacity 200ms ease'
          backdrop.style.opacity = '0'
        }
        if (indicator) {
          indicator.style.transition = reducedMotion
            ? 'none'
            : 'opacity 180ms ease, transform 180ms ease'
          indicator.style.opacity = '0'
          indicator.style.transform = 'translate3d(-18px, -50%, 0) scale(0.86)'
        }

        cleanupTimer = window.setTimeout(
          () => {
            cleanupTimer = null
            clearVisualStyles()
          },
          reducedMotion ? 0 : 230
        )
      }
    }

    function handleTouchEnd(e: TouchEvent) {
      if (mode === 'swiping') {
        const touch = e.changedTouches[0]
        const finalDx = touch ? touch.clientX - startX : lastX - startX
        finishSwipe(finalDx)
      }
      mode = 'idle'
    }

    function handleTouchCancel() {
      if (mode === 'swiping') {
        finishSwipe(0)
      }
      mode = 'idle'
    }

    stage.addEventListener('touchstart', handleTouchStart, { passive: true })
    stage.addEventListener('touchmove', handleTouchMove, { passive: false })
    stage.addEventListener('touchend', handleTouchEnd, { passive: true })
    stage.addEventListener('touchcancel', handleTouchCancel, { passive: true })

    return () => {
      if (cleanupTimer !== null) window.clearTimeout(cleanupTimer)
      clearVisualStyles()
      stage.removeEventListener('touchstart', handleTouchStart)
      stage.removeEventListener('touchmove', handleTouchMove)
      stage.removeEventListener('touchend', handleTouchEnd)
      stage.removeEventListener('touchcancel', handleTouchCancel)
    }
  }, [stageRef, backdropRef, indicatorRef, edgeExclusionPx, minDistancePx])
}
