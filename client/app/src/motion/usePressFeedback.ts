import { useEffect } from 'react'

// The CSS active state follows the finger. The release starts on activation,
// including a keyboard click, even if the press lasted less than a frame.
export function usePressFeedback() {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const releases = new WeakMap<Element, Animation>()
    function release(event: MouseEvent) {
      if (reduced.matches || !(event.target instanceof Element)) return
      const control = event.target.closest('button, a.identity-button, summary')
      if (!control?.animate || control.matches(':disabled, [aria-disabled="true"]')) return
      releases.get(control)?.cancel()
      const wide = control.clientWidth > 210
      const feedback = control.animate([
        { scale: wide ? '.98' : '.93', translate: '0 2px', easing: 'cubic-bezier(.14,.7,.32,1)' },
        { scale: wide ? '1.012' : '1.045', translate: '0 -1px', offset: .52, easing: 'ease-in-out' },
        { scale: '1', translate: '0 0' },
      ], { duration: 275 })
      releases.set(control, feedback)
    }
    document.addEventListener('click', release, true)
    return () => document.removeEventListener('click', release, true)
  }, [])
}
