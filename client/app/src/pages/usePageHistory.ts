import { BackGuard } from './useBackGuard'
import { useContext, useEffect, useEffectEvent, useRef } from 'react'
import type { Page } from '../progress'

type Entry = { section: Page; level?: number; owner?: string; scroll?: number; source?: number; finished?: boolean }

export function usePageHistory(page: Page, userId: string, restore: (entry: Entry) => void) {
  const guard = useContext(BackGuard)
  const closing = useRef(false)
  const pending = useRef<Entry | null>(null)
  const onPop = useEffectEvent((event: PopStateEvent) => {
    const entry = event.state?.rugo as Entry | undefined
    const allowed = closing.current
    closing.current = false
    if (!entry) return
    if (!allowed && guard?.current) {
      history.pushState(guard.current.state, '')
      guard.current.interrupt()
      return
    }
    if (entry.finished) {
      history.replaceState({ rugo: { section: entry.section } }, '')
      restore({ section: entry.section })
      return
    }
    if (entry.level !== undefined && entry.owner !== userId) {
      history.replaceState({ rugo: { section: page } }, '')
      return
    }
    restore(entry)
  })
  useEffect(() => {
    const previous = history.scrollRestoration
    history.scrollRestoration = 'manual'
    const existing = history.state?.rugo as Entry | undefined
    if (existing?.level !== undefined && !existing.finished) pending.current = existing
    if (existing?.finished) history.replaceState({ rugo: { section: 'Learn' } }, '')
    if (!existing) history.replaceState({ rugo: { section: 'Learn' } }, '')
    window.addEventListener('popstate', onPop)
    return () => {
      window.removeEventListener('popstate', onPop)
      history.scrollRestoration = previous
    }
  }, [])

  const reopen = useEffectEvent((entry: Entry) => restore(entry))
  useEffect(() => {
    if (!userId || !pending.current) return
    const entry = pending.current
    pending.current = null
    if (entry.owner === userId) reopen(entry)
  }, [userId])

  function enterLevel(level: number) {
    if (history.state?.rugo?.level !== undefined) {
      history.replaceState({ rugo: { section: page, level, owner: userId } }, '')
    } else {
      history.replaceState({ rugo: { section: page, scroll: window.scrollY, source: level } }, '')
      history.pushState({ rugo: { section: page, level, owner: userId } }, '')
    }
  }

  function switchPage(section: Page) {
    if (history.state?.rugo?.level !== undefined) history.replaceState({ rugo: { section } }, '')
    else if (section !== page) history.pushState({ rugo: { section } }, '')
  }

  function close() {
    if (closing.current) return
    if (history.state?.rugo?.level !== undefined || page === 'Sprint' || page === 'Custom') {
      closing.current = true
      history.back()
    }
    else restore({ section: page })
  }
  function markFinished(finished = true) {
    const entry = history.state?.rugo
    if (entry?.level !== undefined) history.replaceState({ rugo: { ...entry, finished } }, '')
  }
  return { enterLevel, switchPage, close, markFinished }
}
