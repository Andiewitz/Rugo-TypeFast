import { useEffect, useRef, useState } from 'react'
import { animate, useReducedMotion } from 'motion/react'
import { EASE } from './tokens'

// Counts from the previous value to the next one. The display starts at zero
// so the first paint counts up instead of snapping into place.
export function AnimatedNumber({ value, duration = 0.6, className }: { value: number; duration?: number; className?: string }) {
  const reduceMotion = useReducedMotion()
  const current = useRef(0)
  const [display, setDisplay] = useState(0)

  useEffect(() => {
    if (reduceMotion) return
    const controls = animate(current.current, value, {
      duration,
      ease: EASE,
      onUpdate: (next) => {
        current.current = next
        setDisplay(next)
      },
    })
    return () => controls.stop()
  }, [value, duration, reduceMotion])

  if (reduceMotion) return <span className={className}>{Math.round(value).toLocaleString()}</span>
  return <span className={className}>{Math.round(display).toLocaleString()}</span>
}
