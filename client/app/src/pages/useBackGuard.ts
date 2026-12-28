import { createContext, useContext, useEffectEvent, useLayoutEffect } from 'react'

// The current activity owns a single registration, independent of render rate.
// The saved state restores its history entry before opening the exit dialog.
export function createBackGuard() {
  let current: { state: unknown; interrupt: () => void } | null = null
  return {
    register(interrupt: () => void) {
      const registration = { state: history.state, interrupt }
      current = registration
      return () => { if (current === registration) current = null }
    },
    intercept() {
      if (!current) return false
      history.pushState(current.state, '')
      current.interrupt()
      return true
    },
  }
}

export const BackGuard = createContext<ReturnType<typeof createBackGuard> | null>(null)

export function useBackGuard(active: boolean, interrupt: () => void) {
  const guard = useContext(BackGuard)
  const onBack = useEffectEvent(interrupt)
  useLayoutEffect(() => {
    if (!guard || !active) return
    const unregister = guard.register(() => onBack())
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      unregister()
      window.removeEventListener('beforeunload', warn)
    }
  }, [guard, active])
}
