import { useEffect, useRef } from 'react'

export function WorkshopBackdrop() {
  const glowRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = glowRef.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (window.matchMedia('(pointer: coarse)').matches) return

    const INTERACTIVE_SELECTOR =
      'header, nav, form, input, select, textarea, [role="menu"], [role="listbox"], [role="dialog"]'
    const FIELD_SELECTOR = 'input, select, textarea'

    const isInteractiveTarget = (target: EventTarget | null) =>
      target instanceof Element && target.closest(INTERACTIVE_SELECTOR) !== null

    const isFieldTarget = (target: EventTarget | null) =>
      target instanceof Element && target.closest(FIELD_SELECTOR) !== null

    let rafId = 0
    let targetX = window.innerWidth * 0.5
    let targetY = 180
    let isOverInteractive = false
    let isPointerInWindow = true
    let suppressedByFocus = false
    let focusAnchorX = targetX
    let focusAnchorY = targetY

    const syncGlowVisibility = () => {
      const visible = isPointerInWindow && !isOverInteractive && !suppressedByFocus
      el.dataset.glow = visible ? 'on' : 'off'
    }

    const update = () => {
      rafId = 0
      el.style.setProperty('--mx', `${Math.round(targetX)}px`)
      el.style.setProperty('--my', `${Math.round(targetY)}px`)
    }

    const onMove = (e: MouseEvent) => {
      targetX = e.clientX
      targetY = e.clientY
      isPointerInWindow = true
      isOverInteractive = isInteractiveTarget(e.target)

      if (!isOverInteractive && suppressedByFocus) {
        const dx = targetX - focusAnchorX
        const dy = targetY - focusAnchorY
        if (dx * dx + dy * dy >= 144) {
          suppressedByFocus = false
        }
      }

      syncGlowVisibility()

      if (!rafId) {
        rafId = window.requestAnimationFrame(update)
      }
    }

    const onFocusIn = (e: FocusEvent) => {
      if (isFieldTarget(e.target) || isInteractiveTarget(e.target)) {
        suppressedByFocus = true
        focusAnchorX = targetX
        focusAnchorY = targetY
        syncGlowVisibility()
      }
    }

    const onFocusOut = () => {
      window.requestAnimationFrame(() => {
        if (!isFieldTarget(document.activeElement)) {
          suppressedByFocus = false
          syncGlowVisibility()
        }
      })
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (isFieldTarget(e.target)) {
        suppressedByFocus = true
        focusAnchorX = targetX
        focusAnchorY = targetY
        syncGlowVisibility()
      }
    }

    const onMouseLeave = () => {
      isPointerInWindow = false
      syncGlowVisibility()
    }

    syncGlowVisibility()

    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('focusin', onFocusIn)
    window.addEventListener('focusout', onFocusOut)
    window.addEventListener('keydown', onKeyDown)
    document.documentElement.addEventListener('mouseleave', onMouseLeave)

    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('focusout', onFocusOut)
      window.removeEventListener('keydown', onKeyDown)
      document.documentElement.removeEventListener('mouseleave', onMouseLeave)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  return (
    <div
      ref={glowRef}
      aria-hidden="true"
      className="workshop-backdrop fixed inset-0 z-0 pointer-events-none overflow-hidden"
    >
      {/* Dual-scale CAD grid + intersection crosshairs */}
      <svg className="absolute inset-0 w-full h-full" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="cad-minor" width="24" height="24" patternUnits="userSpaceOnUse">
            <path
              d="M 24 0 L 0 0 0 24"
              fill="none"
              stroke="var(--line)"
              strokeWidth="0.75"
              strokeOpacity="0.55"
            />
          </pattern>
          <pattern id="cad-major" width="120" height="120" patternUnits="userSpaceOnUse">
            <rect width="120" height="120" fill="url(#cad-minor)" />
            <path
              d="M 120 0 L 0 0 0 120"
              fill="none"
              stroke="var(--line)"
              strokeWidth="1"
              strokeOpacity="0.95"
            />
            {/* Registration crosshair at each 120px intersection */}
            <path
              d="M -5 0 H 5 M 0 -5 V 5 M 115 0 H 125 M 120 -5 V 5 M -5 120 H 5 M 0 115 V 125"
              stroke="var(--ink-2)"
              strokeWidth="1.2"
              strokeOpacity="0.45"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#cad-major)" />
      </svg>

      {/* Top overhead workbench light */}
      <div className="workshop-overhead-glow absolute inset-0" />

      {/* Pointer-following subtle inspection lamp */}
      <div className="workshop-cursor-glow absolute inset-0 hidden sm:block" />

      {/* Technical CAD wrench + caliper blueprint linework in corners */}
      <svg
        width="380"
        height="380"
        viewBox="0 0 360 360"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="absolute -right-10 -bottom-10 text-ink-2 opacity-[0.18] hidden sm:block"
      >
        <circle cx="180" cy="180" r="142" stroke="currentColor" strokeWidth="1.2" strokeDasharray="6 6" />
        <circle cx="180" cy="180" r="98" stroke="currentColor" strokeWidth="1.2" />
        <polygon
          points="180,104 246,142 246,218 180,256 114,218 114,142"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <circle cx="180" cy="180" r="36" stroke="currentColor" strokeWidth="1.75" />
        <path d="M180 20V340M20 180H340" stroke="currentColor" strokeWidth="0.9" strokeDasharray="4 8" />
        <path d="M52 52L96 96M264 264L308 308M308 52L264 96M96 264L52 308" stroke="currentColor" strokeWidth="0.9" />
      </svg>

      {/* Subtle left-edge vernier ruler scale */}
      <svg
        width="28"
        height="480"
        viewBox="0 0 28 480"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="absolute left-2 top-24 text-ink-2 opacity-[0.32] hidden lg:block"
      >
        {Array.from({ length: 49 }, (_, i) => {
          const y = i * 10
          const isMajor = i % 5 === 0
          return (
            <line
              key={i}
              x1="0"
              y1={y}
              x2={isMajor ? 18 : 9}
              y2={y}
              stroke="currentColor"
              strokeWidth={isMajor ? 1.2 : 0.75}
            />
          )
        })}
      </svg>
    </div>
  )
}
