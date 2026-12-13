import { useEffect, useRef } from 'react'

export function WorkshopBackdrop() {
  const glowRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = glowRef.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (window.matchMedia('(pointer: coarse)').matches) return

    let rafId = 0
    let targetX = window.innerWidth * 0.5
    let targetY = 180

    const update = () => {
      rafId = 0
      el.style.setProperty('--mx', `${Math.round(targetX)}px`)
      el.style.setProperty('--my', `${Math.round(targetY)}px`)
    }

    const onMove = (e: MouseEvent) => {
      targetX = e.clientX
      targetY = e.clientY
      if (!rafId) {
        rafId = window.requestAnimationFrame(update)
      }
    }

    window.addEventListener('mousemove', onMove, { passive: true })
    return () => {
      window.removeEventListener('mousemove', onMove)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [])

  return (
    <div
      ref={glowRef}
      aria-hidden="true"
      className="workshop-backdrop fixed inset-0 -z-10 pointer-events-none overflow-hidden"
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
              strokeOpacity="0.34"
            />
          </pattern>
          <pattern id="cad-major" width="120" height="120" patternUnits="userSpaceOnUse">
            <rect width="120" height="120" fill="url(#cad-minor)" />
            <path
              d="M 120 0 L 0 0 0 120"
              fill="none"
              stroke="var(--line)"
              strokeWidth="1"
              strokeOpacity="0.65"
            />
            {/* Registration crosshair at each 120px intersection */}
            <path
              d="M -4 0 H 4 M 0 -4 V 4 M 116 0 H 124 M 120 -4 V 4 M -4 120 H 4 M 0 116 V 124"
              stroke="var(--ink-2)"
              strokeWidth="1"
              strokeOpacity="0.28"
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
        width="360"
        height="360"
        viewBox="0 0 360 360"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="absolute -right-12 -bottom-12 text-ink-2 opacity-[0.09] hidden sm:block"
      >
        <circle cx="180" cy="180" r="142" stroke="currentColor" strokeWidth="1" strokeDasharray="6 6" />
        <circle cx="180" cy="180" r="98" stroke="currentColor" strokeWidth="1" />
        <polygon
          points="180,104 246,142 246,218 180,256 114,218 114,142"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <circle cx="180" cy="180" r="36" stroke="currentColor" strokeWidth="1.5" />
        <path d="M180 20V340M20 180H340" stroke="currentColor" strokeWidth="0.75" strokeDasharray="4 8" />
        <path d="M52 52L96 96M264 264L308 308M308 52L264 96M96 264L52 308" stroke="currentColor" strokeWidth="0.75" />
      </svg>

      {/* Subtle left-edge vernier ruler scale */}
      <svg
        width="28"
        height="480"
        viewBox="0 0 28 480"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="absolute left-2 top-24 text-ink-2 opacity-[0.18] hidden lg:block"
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
