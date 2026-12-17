export type TicketCategory = 'bug' | 'feature' | 'account'
export type TicketPriority = 'low' | 'normal' | 'high'

export const SUPPORT_SCHEMA_VERSION = 1
export const SUPPORT_TICKET_HISTORY_KEY = 'rugo-support-tickets-v1'
export const SUPPORT_TICKET_HISTORY_LIMIT = 20

export const TICKET_CATEGORIES: TicketCategory[] = ['bug', 'feature', 'account']

export const TICKET_CATEGORY_META: Record<TicketCategory, { label: string; description: string }> = {
  bug: { label: 'Bug', description: 'Something is broken or behaves in the wrong way.' },
  feature: { label: 'Feature request', description: 'Ask for a new tool, screen, or improvement.' },
  account: { label: 'Account issue', description: 'Sign-in, verification, password reset, or profile trouble.' },
}

const CATEGORY_PREFIX: Record<TicketCategory, string> = { bug: 'BUG', feature: 'FEAT', account: 'ACCT' }

export type TicketDraft = {
  category: TicketCategory
  title: string
  description: string
  steps: string
  expected: string
  priority: TicketPriority
}

export type NormalizedTicketDraft = {
  category: TicketCategory
  title: string
  description: string
  steps: string[]
  expected: string | null
  priority: TicketPriority
}

export type TicketField = keyof TicketDraft

export type ValidationResult =
  | { ok: true; value: NormalizedTicketDraft }
  | { ok: false; errors: Partial<Record<TicketField, string>> }

export type SupportProgressSummary = {
  completed: number
  lessons: number
  bestWpm: number
  xp: number
  streak: number
  todayLessons: number
}

export type TicketDiagnostics = {
  appVersion: string
  page: string
  route: string
  userAgent: string
  locale: string
  viewport: string
  signedIn: boolean
  handle?: string | null
  storageAvailable: boolean
  keyboardLayout?: string | null
  progress?: SupportProgressSummary | null
}

export type SupportTicket = {
  schema_version: 1
  id: string
  category: TicketCategory
  category_label: string
  title: string
  description: string
  steps: string[]
  expected: string | null
  priority: TicketPriority
  status: 'open'
  created_at: string
  tags: string[]
  reporter: { signed_in: boolean; handle: string | null }
  context: {
    app: 'Rugo'
    app_version: string
    page: string
    route: string
    locale: string
    user_agent: string
    viewport: string
    storage_available: boolean
    keyboard_layout: string | null
    progress: {
      completed: number
      lessons: number
      best_wpm: number
      xp: number
      streak: number
      today_lessons: number
    } | null
  }
  agent: {
    kind: 'code-agent'
    instructions: string[]
    checks: string[]
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function validCategory(value: unknown): value is TicketCategory {
  return value === 'bug' || value === 'feature' || value === 'account'
}

function validPriority(value: unknown): value is TicketPriority {
  return value === 'low' || value === 'normal' || value === 'high'
}

/**
 * Validate and normalize a support ticket draft.
 *
 * Returns field-level errors without throwing so the Support page can show
 * inline messages. Empty optional fields become an empty step list and a null
 * expected value; every other value is trimmed.
 */
export function validateTicketDraft(draft: Partial<TicketDraft> | null | undefined): ValidationResult {
  const source = draft ?? {}
  const errors: Partial<Record<TicketField, string>> = {}

  const category = source.category
  if (!validCategory(category)) errors.category = 'Choose a ticket category.'

  const title = text(source.title)
  if (!title) errors.title = 'Add a short title.'
  else if (title.length < 3) errors.title = 'Title must be at least 3 characters.'
  else if (title.length > 120) errors.title = 'Keep the title to 120 characters or fewer.'

  const description = text(source.description)
  if (description.length < 10) errors.description = 'Describe the issue in at least 10 characters.'
  else if (description.length > 2000) errors.description = 'Keep the description to 2000 characters or fewer.'

  const stepsRaw = text(source.steps)
  if (stepsRaw.length > 1500) errors.steps = 'Keep the steps to 1500 characters or fewer.'

  const expectedRaw = text(source.expected)
  if (expectedRaw.length > 500) errors.expected = 'Keep expected behavior to 500 characters or fewer.'

  const priority = source.priority
  if (!validPriority(priority)) errors.priority = 'Choose a priority.'

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  const steps = stepsRaw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)

  return {
    ok: true,
    value: {
      category: category as TicketCategory,
      title,
      description,
      steps,
      expected: expectedRaw || null,
      priority: priority as TicketPriority,
    },
  }
}

function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 8).padEnd(6, '0')
}

function compactSuffix(value: string): string {
  const cleaned = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
  return cleaned.padEnd(6, '0')
}

function utcDate(now: Date): string {
  return `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`
}

/** Deterministic ticket id for a category, UTC day, and random suffix. */
export function ticketId(category: TicketCategory, now: Date = new Date(), suffix: string = randomSuffix()): string {
  return `RUGO-${CATEGORY_PREFIX[category] ?? 'BUG'}-${utcDate(now)}-${compactSuffix(suffix)}`
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
}

function agentGuidance(category: TicketCategory): { instructions: string[]; checks: string[] } {
  const common = 'Treat this as a Rugo support ticket from the Support page. Find the cause in the repository and make the smallest safe change that satisfies the ticket.'
  if (category === 'feature') {
    return {
      instructions: [
        common,
        'This is a feature request. Keep the change scoped to the request and extend the existing architecture instead of replacing it.',
        'Update the related tests and documentation when behavior changes.',
      ],
      checks: [
        'The requested behavior works from the named area or Support page.',
        'Edge cases from the ticket are covered by tests.',
        'Docs describe the behavior if it changed.',
        'Relevant tests, typecheck, and build pass.',
      ],
    }
  }
  if (category === 'account') {
    return {
      instructions: [
        common,
        'This is an account issue. Check the account, sign-in, profile, and session paths. Do not expose secrets or personal data in responses or logs.',
        'Add a focused test for the account failure mode and update docs if behavior changes.',
      ],
      checks: [
        'The account flow handles the reported case safely.',
        'No password, token, email, or authorization header leaks into responses or logs.',
        'A focused test covers the account failure mode.',
        'Relevant tests and typecheck pass.',
      ],
    }
  }
  return {
    instructions: [
      common,
      'This is a bug report. Reproduce the bug with the steps and context when possible.',
      'Add a regression test that fails before the fix and passes after it.',
    ],
    checks: [
      'The steps reproduce the reported problem before the fix.',
      'The fix makes the reported outcome pass.',
      'A focused regression test covers the bug.',
      'Relevant tests and typecheck pass.',
    ],
  }
}

/**
 * Build an agent-ready JSON ticket from a draft and browser diagnostics.
 *
 * Only whitelisted diagnostics fields are copied. Email, tokens, and headers
 * are never read from the browser. Throws when the draft is invalid so callers
 * must validate first (or catch the error).
 */
export function buildSupportTicket(
  draft: Partial<TicketDraft> | null | undefined,
  diagnostics: TicketDiagnostics,
  options: { now?: Date; suffix?: string } = {},
): SupportTicket {
  const result = validateTicketDraft(draft)
  if (!result.ok) {
    const first = Object.values(result.errors)[0] ?? 'Invalid ticket.'
    throw new Error(first)
  }
  const value = result.value
  const now = options.now ?? new Date()
  const handle = diagnostics.signedIn && diagnostics.handle ? text(diagnostics.handle).toLowerCase() || null : null
  const progress = diagnostics.progress
    ? {
        completed: safeNumber(diagnostics.progress.completed),
        lessons: safeNumber(diagnostics.progress.lessons),
        best_wpm: safeNumber(diagnostics.progress.bestWpm),
        xp: safeNumber(diagnostics.progress.xp),
        streak: safeNumber(diagnostics.progress.streak),
        today_lessons: safeNumber(diagnostics.progress.todayLessons),
      }
    : null
  const id = ticketId(value.category, now, options.suffix)
  return {
    schema_version: SUPPORT_SCHEMA_VERSION,
    id,
    category: value.category,
    category_label: TICKET_CATEGORY_META[value.category].label,
    title: value.title,
    description: value.description,
    steps: value.steps,
    expected: value.expected,
    priority: value.priority,
    status: 'open',
    created_at: now.toISOString(),
    tags: [value.category, 'support-page'],
    reporter: { signed_in: Boolean(diagnostics.signedIn), handle },
    context: {
      app: 'Rugo',
      app_version: text(diagnostics.appVersion),
      page: text(diagnostics.page),
      route: text(diagnostics.route),
      locale: text(diagnostics.locale),
      user_agent: text(diagnostics.userAgent),
      viewport: text(diagnostics.viewport),
      storage_available: Boolean(diagnostics.storageAvailable),
      keyboard_layout: diagnostics.keyboardLayout ? text(diagnostics.keyboardLayout) : null,
      progress,
    },
    agent: { kind: 'code-agent', ...agentGuidance(value.category) },
  }
}

/** Request body for POST /v1/support/tickets. Keeps only server-needed fields. */
export function supportTicketRequest(ticket: SupportTicket) {
  return {
    schema_version: ticket.schema_version,
    id: ticket.id,
    category: ticket.category,
    title: ticket.title,
    description: ticket.description,
    steps: ticket.steps,
    expected: ticket.expected,
    priority: ticket.priority,
    created_at: ticket.created_at,
    reporter: ticket.reporter,
    context: ticket.context,
    agent: ticket.agent,
  }
}

/** Pretty JSON text with a trailing newline for file download. */
export function serializeSupportTicket(ticket: SupportTicket): string {
  return `${JSON.stringify(ticket, null, 2)}\n`
}

/** Safe lowercase filename for a ticket JSON download. */
export function ticketFilename(ticket: SupportTicket): string {
  const tail = ticket.id.toLowerCase().replace(/^rugo-/, '').replace(/[^a-z0-9-]+/g, '-')
  return `rugo-ticket-${tail || 'ticket'}.json`
}

function isSupportTicket(value: unknown): value is SupportTicket {
  if (!value || typeof value !== 'object') return false
  const ticket = value as Partial<SupportTicket>
  return ticket.schema_version === 1
    && validCategory(ticket.category)
    && typeof ticket.id === 'string' && ticket.id.length > 0
    && typeof ticket.title === 'string' && ticket.title.length > 0
    && typeof ticket.description === 'string' && ticket.description.length > 0
    && typeof ticket.created_at === 'string'
    && ticket.status === 'open'
}

type StorageReader = { getItem: (key: string) => string | null }
type StorageWriter = { setItem: (key: string, value: string) => void }
type StorageRemover = { removeItem: (key: string) => void }

function defaultStorage<T>(): T | undefined {
  return typeof localStorage !== 'undefined' ? (localStorage as unknown as T) : undefined
}

/** Read valid tickets from local history. Bad JSON and blocked storage return []. */
export function readSupportTickets(storage: StorageReader | undefined = defaultStorage<StorageReader>()): SupportTicket[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(SUPPORT_TICKET_HISTORY_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isSupportTicket).slice(0, SUPPORT_TICKET_HISTORY_LIMIT)
  } catch {
    return []
  }
}

/** Save a ticket at the front of local history, replacing a duplicate id. */
export function saveSupportTicket(ticket: SupportTicket, storage: (StorageWriter & StorageReader) | undefined = defaultStorage<StorageWriter & StorageReader>()): boolean {
  if (!storage || !isSupportTicket(ticket)) return false
  try {
    const existing = readSupportTickets(storage)
    const next = [ticket, ...existing.filter(item => item.id !== ticket.id)].slice(0, SUPPORT_TICKET_HISTORY_LIMIT)
    storage.setItem(SUPPORT_TICKET_HISTORY_KEY, JSON.stringify(next))
    return true
  } catch {
    return false
  }
}

/** Remove one ticket from local history. Returns false when storage is blocked. */
export function removeSupportTicket(id: string, storage: (StorageWriter & StorageReader & StorageRemover) | undefined = defaultStorage<StorageWriter & StorageReader & StorageRemover>()): boolean {
  if (!storage) return false
  try {
    const next = readSupportTickets(storage).filter(ticket => ticket.id !== id)
    storage.setItem(SUPPORT_TICKET_HISTORY_KEY, JSON.stringify(next))
    return true
  } catch {
    return false
  }
}

/** Clear local ticket history. Returns false when storage is blocked. */
export function clearSupportTickets(storage: StorageRemover | undefined = defaultStorage<StorageRemover>()): boolean {
  if (!storage) return false
  try {
    storage.removeItem(SUPPORT_TICKET_HISTORY_KEY)
    return true
  } catch {
    return false
  }
}

/** Filter history by one category or return every ticket for `all`. */
export function filterSupportTickets(tickets: SupportTicket[], category: TicketCategory | 'all'): SupportTicket[] {
  return category === 'all' ? tickets : tickets.filter(ticket => ticket.category === category)
}

/** Counts for the Support page filter chips. */
export function supportTicketCounts(tickets: SupportTicket[]): { all: number; bug: number; feature: number; account: number } {
  const counts = { all: tickets.length, bug: 0, feature: 0, account: 0 }
  for (const ticket of tickets) counts[ticket.category] += 1
  return counts
}

export type DownloadEnvironment = {
  document?: Pick<Document, 'createElement' | 'body'> | null
  url?: { createObjectURL: (blob: Blob) => string; revokeObjectURL: (url: string) => void } | null
  createBlob?: (parts: BlobPart[], options: BlobPropertyBag) => Blob
}

/**
 * Trigger a browser download for a ticket JSON file.
 *
 * The environment is injectable so node tests can assert the filename, blob
 * content, click, cleanup, and URL revocation. Returns false when browser APIs
 * are unavailable or the download throws.
 */
export function downloadSupportTicket(ticket: SupportTicket, env: DownloadEnvironment = {}): boolean {
  const doc = env.document !== undefined ? env.document : (typeof document !== 'undefined' ? document : null)
  const urlApi = env.url !== undefined ? env.url : (typeof URL !== 'undefined' ? URL : null)
  const createBlob = env.createBlob !== undefined
    ? env.createBlob
    : (typeof Blob !== 'undefined' ? (parts: BlobPart[], options: BlobPropertyBag) => new Blob(parts, options) : null)
  if (!doc || !urlApi || !createBlob || !doc.createElement) return false
  let objectURL: string | null = null
  try {
    const blob = createBlob([serializeSupportTicket(ticket)], { type: 'application/json' })
    objectURL = urlApi.createObjectURL(blob)
    const anchor = doc.createElement('a')
    anchor.href = objectURL
    anchor.download = ticketFilename(ticket)
    anchor.rel = 'noopener'
    doc.body?.appendChild?.(anchor)
    anchor.click()
    anchor.remove?.()
    return true
  } catch {
    return false
  } finally {
    if (objectURL) {
      try { urlApi.revokeObjectURL(objectURL) } catch { /* the browser will clean it up */ }
    }
  }
}
