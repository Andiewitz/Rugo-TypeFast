type DeviceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

// Keep callers on their scoped key even when the browser refuses storage.
// Reads and writes are caught by the feature's own storage helpers.
export function accountStorage(userId: string, device?: DeviceStorage): DeviceStorage {
  function scoped(key: string) {
    if (!userId) throw new Error('Account required')
    return `${key}:${userId}`
  }
  return {
    getItem: key => (device ?? localStorage).getItem(scoped(key)),
    setItem: (key, value) => (device ?? localStorage).setItem(scoped(key), value),
    removeItem: key => (device ?? localStorage).removeItem(scoped(key)),
  }
}
