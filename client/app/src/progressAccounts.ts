import { PROGRESS_STORAGE_KEY, initialProgress, readProgressAt, type Progress } from './progress.ts'

// A device can hold progress for one account at a time. The owner marker says
// whose blob `rugo-progress` is; a per-account stash keeps the other account's
// copy so switching back restores it instead of losing unsynced clears.
export const PROGRESS_OWNER_KEY = 'rugo-progress-owner'

export function accountProgressKey(ownerId: string): string {
  return `${PROGRESS_STORAGE_KEY}:account:${ownerId}`
}

export type AccountSwitch = {
  /** What the signed-in account should see and build on. */
  progress: Progress
  /** This account's local copy to backfill to the server, if it has one. */
  upload: Progress | null
  /** The outgoing account's blob, to stash before the new one takes over. */
  stash: { owner: string; progress: Progress } | null
}

/**
 * Decide what the device shows and uploads when an account signs in.
 *
 * Anonymous progress belongs to the first account that signs in. Once the
 * blob has an owner, signing into a different account starts from that
 * account's own saved copy (or empty) and never uploads the outgoing
 * account's clears — the outgoing copy is stashed under its owner instead.
 */
export function planAccountSwitch(
  owner: string | null,
  target: string,
  active: Progress,
  saved: Progress | null,
): AccountSwitch {
  if (owner === null || owner === target) return { progress: active, upload: active, stash: null }
  return { progress: saved ?? initialProgress(), upload: saved, stash: { owner, progress: active } }
}

function readOwner(): string | null {
  try {
    return localStorage.getItem(PROGRESS_OWNER_KEY)
  } catch {
    return null
  }
}

function hasStored(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null
  } catch {
    return false
  }
}

/**
 * Apply a sign-in to storage before any network work. The switch is kept even
 * when the server is unreachable: the device still shows the right account's
 * progress, and the next sign-in retries the backfill.
 */
export function applyAccountSwitch(target: string, active: Progress): AccountSwitch {
  const owner = readOwner()
  const savedKey = accountProgressKey(target)
  const saved = owner !== null && owner !== target && hasStored(savedKey) ? readProgressAt(savedKey) : null
  const result = planAccountSwitch(owner, target, active, saved)

  try {
    if (result.stash) localStorage.setItem(accountProgressKey(result.stash.owner), JSON.stringify(result.stash.progress))
    if (saved) localStorage.removeItem(savedKey)
    if (result.progress !== active) localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(result.progress))
    localStorage.setItem(PROGRESS_OWNER_KEY, target)
  } catch {
    // Storage is optional; the in-memory switch still keeps the accounts apart.
  }

  return result
}
