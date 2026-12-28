import { createContext, useContext, useLayoutEffect, type RefObject } from 'react'

type Guard = null | { state: unknown; interrupt: () => void }
export const BackGuard = createContext<RefObject<Guard> | null>(null)

// Keep live work in memory. Browser Back opens the activity's own exit dialog.
// Explicit completion or discard bypasses the guard in usePageHistory.close.
export function useBackGuard(active: boolean, interrupt: () => void) {
  const guard = useContext(BackGuard)
  useLayoutEffect(() => {
    if (!guard || !active) return
    const current = { state: history.state, interrupt }
    guard.current = current
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      if (guard.current === current) guard.current = null
      window.removeEventListener('beforeunload', warn)
    }
  }, [guard, active, interrupt])
}
