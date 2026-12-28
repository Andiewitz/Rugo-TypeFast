import { useEffect, useState } from 'react'

export function beatLength() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1040
}

// Start with the first paint. Later background refreshes keep the existing
// screen visible and never restart the timer.
export function useOpeningBeat() {
  const [remaining, setRemaining] = useState(beatLength)
  useEffect(() => {
    if (!remaining) return
    const timer = window.setTimeout(() => setRemaining(0), remaining)
    return () => window.clearTimeout(timer)
  }, [remaining])
  return remaining > 0
}
