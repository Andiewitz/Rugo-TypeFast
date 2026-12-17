import { sanitizeKeyModel, type KeyModel } from './adaptive.ts'

/** Per-device storage for the adaptive key model, separate from account progress. */
export type AdaptiveStorage = {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

export const KEY_MODEL_STORAGE_KEY = 'rugo-key-model'

function defaultStorage(): AdaptiveStorage | undefined {
  try {
    return localStorage
  } catch {
    return undefined
  }
}

/** Read and clean the saved key model. Corrupt or missing data reads as empty. */
export function readKeyModel(storage: AdaptiveStorage | undefined = defaultStorage()): KeyModel {
  if (!storage) return {}
  try {
    return sanitizeKeyModel(JSON.parse(storage.getItem(KEY_MODEL_STORAGE_KEY) || 'null'))
  } catch {
    return {}
  }
}

/** Save the key model. Returns false when storage refused the write. */
export function writeKeyModel(model: KeyModel, storage: AdaptiveStorage | undefined = defaultStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(KEY_MODEL_STORAGE_KEY, JSON.stringify(sanitizeKeyModel(model)))
    return true
  } catch {
    return false
  }
}

/** Drop the saved key model (used when a learner resets local data). */
export function clearKeyModel(storage: AdaptiveStorage | undefined = defaultStorage()): void {
  if (!storage) return
  try {
    storage.removeItem(KEY_MODEL_STORAGE_KEY)
  } catch {
    // Nothing to clear in a browser that refuses storage.
  }
}
