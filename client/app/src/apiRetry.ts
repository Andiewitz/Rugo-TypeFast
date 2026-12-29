// Cooldowns are tab-local. They expire automatically and never persist a
// token. An API limit on one operation must not block a different one.
export type Cooldown = { retryAt: number }
export function retryTime(header: string | null, now = Date.now()): number {
  const value = header?.trim() ?? ''
  const deadline = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value)
  return Number.isFinite(deadline) ? Math.max(now + 1000, deadline) : now + 2000
}

export function retryDelay(attempt: number, retryAt = 0, now = Date.now()): number {
  const backoff = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5))
  return Math.min(2147483647, Math.max(backoff, retryAt - now))
}

type Operation = 'lesson' | 'progress' | 'import' | 'save' | 'league' | 'profile' | 'edit' | 'visitor' | 'session'
const cooldowns = new Map<Operation, number>()

export function retryDeadline(operation: Operation): number {
  return cooldowns.get(operation) ?? 0
}

export async function apiRequest(operation: Operation, url: string, options: RequestInit): Promise<Response> {
  const until = retryDeadline(operation)
  const remaining = until - Date.now()
  if (remaining > 0) {
    return new Response(null, { status: 429, headers: { 'Retry-After': String(Math.ceil(remaining / 1000)) } })
  }
  const response = await fetch(url, options)
  if (response.status === 429) {
    const deadline = retryTime(response.headers.get('Retry-After'))
    cooldowns.set(operation, Math.max(deadline, cooldowns.get(operation) ?? 0))
  }
  return response
}

export function rateLimitMessage(response: Response): string {
  const seconds = Math.ceil((retryTime(response.headers.get('Retry-After')) - Date.now()) / 1000)
  return `Too many requests. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`
}
