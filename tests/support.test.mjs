import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SUPPORT_SCHEMA_VERSION,
  SUPPORT_TICKET_HISTORY_KEY,
  buildSupportTicket,
  clearSupportTickets,
  downloadSupportTicket,
  filterSupportTickets,
  readSupportTickets,
  removeSupportTicket,
  saveSupportTicket,
  serializeSupportTicket,
  supportTicketCounts,
  supportTicketRequest,
  ticketFilename,
  ticketId,
  validateTicketDraft,
} from '../client/app/src/support.ts'

function memoryStorage() {
  const state = new Map()
  return {
    storage: {
      getItem: key => (state.has(key) ? state.get(key) : null),
      setItem: (key, value) => { state.set(key, String(value)) },
      removeItem: key => { state.delete(key) },
    },
    state,
  }
}

function draft(overrides = {}) {
  return {
    category: 'bug',
    title: 'Sprint timer does not stop',
    description: 'The sprint timer keeps counting after the text ends.',
    steps: 'Open Practice\nStart sprint\nFinish the text',
    expected: 'The timer stops at zero.',
    priority: 'high',
    ...overrides,
  }
}

function diagnostics(overrides = {}) {
  return {
    appVersion: '1.1.1',
    page: 'Support',
    route: '/',
    userAgent: 'TestAgent/1.0',
    locale: 'en-US',
    viewport: '1280x720',
    signedIn: true,
    handle: 'alice_1',
    storageAvailable: true,
    keyboardLayout: 'qwerty',
    progress: { completed: 4, lessons: 7, bestWpm: 52, xp: 180, streak: 3, todayLessons: 2 },
    ...overrides,
  }
}

test('validateTicketDraft normalizes a valid bug ticket', () => {
  const result = validateTicketDraft(draft({ title: '  Sprint timer  ', description: '  Timer keeps running after the end.  ' }))
  assert.equal(result.ok, true)
  assert.deepEqual(result.value, {
    category: 'bug',
    title: 'Sprint timer',
    description: 'Timer keeps running after the end.',
    steps: ['Open Practice', 'Start sprint', 'Finish the text'],
    expected: 'The timer stops at zero.',
    priority: 'high',
  })
})

test('validateTicketDraft returns every field error for bad input', () => {
  const result = validateTicketDraft({
    category: 'nope',
    title: 'ab',
    description: 'short',
    steps: 'x'.repeat(1501),
    expected: 'y'.repeat(501),
    priority: 'urgent',
  })
  assert.equal(result.ok, false)
  assert.equal(result.errors.category, 'Choose a ticket category.')
  assert.equal(result.errors.title, 'Title must be at least 3 characters.')
  assert.equal(result.errors.description, 'Describe the issue in at least 10 characters.')
  assert.equal(result.errors.steps, 'Keep the steps to 1500 characters or fewer.')
  assert.equal(result.errors.expected, 'Keep expected behavior to 500 characters or fewer.')
  assert.equal(result.errors.priority, 'Choose a priority.')
})

test('validateTicketDraft rejects empty and overlong text', () => {
  const empty = validateTicketDraft({ category: 'feature', title: '', description: '', steps: '', expected: '', priority: 'normal' })
  assert.equal(empty.ok, false)
  assert.equal(empty.errors.title, 'Add a short title.')
  assert.equal(empty.errors.description, 'Describe the issue in at least 10 characters.')
  const long = validateTicketDraft(draft({ title: 't'.repeat(121), description: 'd'.repeat(2001) }))
  assert.equal(long.ok, false)
  assert.equal(long.errors.title, 'Keep the title to 120 characters or fewer.')
  assert.equal(long.errors.description, 'Keep the description to 2000 characters or fewer.')
})

test('validateTicketDraft handles missing optional values and unknown categories', () => {
  const result = validateTicketDraft({
    category: 'account',
    title: 'Cannot sign in',
    description: 'The login form rejects my password after reset.',
    steps: '\n\n',
    expected: '',
    priority: 'normal',
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.steps, [])
  assert.equal(result.value.expected, null)
  const missing = validateTicketDraft({ title: 'x' })
  assert.equal(missing.ok, false)
  assert.ok(missing.errors.category)
  assert.ok(missing.errors.description)
  assert.ok(missing.errors.priority)
})

test('ticketId uses category prefix, UTC date, and sanitized suffix', () => {
  const now = new Date('2026-12-17T23:30:00Z')
  assert.equal(ticketId('bug', now, 'ab-12cd'), 'RUGO-BUG-20261217-AB12CD')
  assert.equal(ticketId('feature', now, 'xyz'), 'RUGO-FEAT-20261217-XYZ000')
  assert.equal(ticketId('account', now, ''), 'RUGO-ACCT-20261217-000000')
  assert.match(ticketId('bug', now), /^RUGO-BUG-20261217-[A-Z0-9]{6}$/)
})

test('buildSupportTicket produces an agent-ready ticket with safe diagnostics only', () => {
  const ticket = buildSupportTicket(draft(), diagnostics(), {
    now: new Date('2026-12-17T23:30:00Z'),
    suffix: 'abc123',
  })
  assert.equal(ticket.schema_version, SUPPORT_SCHEMA_VERSION)
  assert.equal(ticket.id, 'RUGO-BUG-20261217-ABC123')
  assert.equal(ticket.category, 'bug')
  assert.equal(ticket.category_label, 'Bug')
  assert.equal(ticket.title, 'Sprint timer does not stop')
  assert.deepEqual(ticket.steps, ['Open Practice', 'Start sprint', 'Finish the text'])
  assert.equal(ticket.expected, 'The timer stops at zero.')
  assert.equal(ticket.priority, 'high')
  assert.equal(ticket.status, 'open')
  assert.equal(ticket.created_at, '2026-12-17T23:30:00.000Z')
  assert.deepEqual(ticket.tags, ['bug', 'support-page'])
  assert.deepEqual(ticket.reporter, { signed_in: true, handle: 'alice_1' })
  assert.deepEqual(ticket.context, {
    app: 'Rugo',
    app_version: '1.1.1',
    page: 'Support',
    route: '/',
    locale: 'en-US',
    user_agent: 'TestAgent/1.0',
    viewport: '1280x720',
    storage_available: true,
    keyboard_layout: 'qwerty',
    progress: {
      completed: 4,
      lessons: 7,
      best_wpm: 52,
      xp: 180,
      streak: 3,
      today_lessons: 2,
    },
  })
  assert.equal(ticket.agent.kind, 'code-agent')
  assert.match(ticket.agent.instructions.join(' '), /reproduce/i)
  assert.match(ticket.agent.checks.join(' '), /regression test/i)
  const json = JSON.stringify(ticket)
  assert.doesNotMatch(json, /email|password|access_token|authorization/i)
})

test('buildSupportTicket picks category-specific agent guidance and rejects invalid drafts', () => {
  const feature = buildSupportTicket(draft({ category: 'feature', title: 'Add dark mode', description: 'Please add a dark color theme.', expected: '' }), diagnostics({ signedIn: false, handle: null }), { now: new Date('2026-12-17T10:00:00Z'), suffix: 'f00ba1' })
  assert.equal(feature.category_label, 'Feature request')
  assert.equal(feature.expected, null)
  assert.deepEqual(feature.reporter, { signed_in: false, handle: null })
  assert.match(feature.agent.instructions.join(' '), /scoped/i)
  assert.match(feature.agent.checks.join(' '), /documentation|docs/i)

  const account = buildSupportTicket(draft({ category: 'account', title: 'Reset email missing', description: 'I never receive the reset email for my account.' }), diagnostics(), { now: new Date('2026-12-17T10:00:00Z'), suffix: 'acct01' })
  assert.equal(account.category_label, 'Account issue')
  assert.match(account.agent.instructions.join(' '), /secret|personal data/i)
  assert.throws(() => buildSupportTicket(draft({ title: '' }), diagnostics()), /short title/i)
})

test('serializeSupportTicket round-trips and ticketFilename is filesystem-safe', () => {
  const ticket = buildSupportTicket(draft(), diagnostics(), { now: new Date('2026-12-17T23:30:00Z'), suffix: 'abc123' })
  const text = serializeSupportTicket(ticket)
  assert.ok(text.endsWith('\n'))
  assert.deepEqual(JSON.parse(text), ticket)
  assert.equal(ticketFilename(ticket), 'rugo-ticket-bug-20261217-abc123.json')
  assert.match(ticketFilename(ticket), /^[a-z0-9-]+\.json$/)
})

test('local history keeps newest 20, deduplicates ids, filters, and counts', () => {
  const { storage, state } = memoryStorage()
  assert.deepEqual(readSupportTickets(storage), [])
  for (let i = 0; i < 22; i++) {
    const category = i % 2 === 0 ? 'bug' : 'feature'
    const ticket = buildSupportTicket(draft({ category, title: `Ticket ${i}`, description: `Description for ticket ${i}.` }), diagnostics(), { now: new Date('2026-12-17T10:00:00Z'), suffix: `a${String(i).padStart(5, '0')}` })
    assert.equal(saveSupportTicket(ticket, storage), true)
  }
  const stored = readSupportTickets(storage)
  assert.equal(stored.length, 20)
  assert.equal(stored[0].title, 'Ticket 21')
  assert.equal(stored[19].title, 'Ticket 2')
  assert.equal(state.has(SUPPORT_TICKET_HISTORY_KEY), true)

  const newest = stored[0]
  const changed = buildSupportTicket(draft({ category: 'feature', title: 'Updated ticket', description: 'A changed feature request description.' }), diagnostics(), { now: new Date('2026-12-17T11:00:00Z'), suffix: newest.id.slice(-6) })
  assert.equal(saveSupportTicket(changed, storage), true)
  assert.equal(readSupportTickets(storage)[0].id, newest.id)
  assert.equal(readSupportTickets(storage)[0].title, 'Updated ticket')
  assert.equal(readSupportTickets(storage).filter(ticket => ticket.id === newest.id).length, 1)
  assert.deepEqual(supportTicketCounts(readSupportTickets(storage)), { all: 20, bug: 10, feature: 10, account: 0 })

  const accountTicket = buildSupportTicket(draft({ category: 'account', title: 'Sign-in problem', description: 'The sign-in form rejects a valid password.' }), diagnostics(), { now: new Date('2026-12-17T12:00:00Z'), suffix: 'acct01' })
  assert.equal(saveSupportTicket(accountTicket, storage), true)
  assert.deepEqual(supportTicketCounts(readSupportTickets(storage)), { all: 20, bug: 9, feature: 10, account: 1 })
  assert.equal(filterSupportTickets(readSupportTickets(storage), 'bug').length, 9)
  assert.equal(filterSupportTickets(readSupportTickets(storage), 'all').length, 20)

  assert.equal(removeSupportTicket(accountTicket.id, storage), true)
  assert.equal(readSupportTickets(storage).some(ticket => ticket.id === accountTicket.id), false)
  assert.equal(clearSupportTickets(storage), true)
  assert.deepEqual(readSupportTickets(storage), [])
})

test('local history tolerates malformed and blocked storage', () => {
  const broken = {
    getItem: () => { throw new Error('blocked') },
    setItem: () => { throw new Error('blocked') },
    removeItem: () => { throw new Error('blocked') },
  }
  assert.deepEqual(readSupportTickets(broken), [])
  const ticket = buildSupportTicket(draft(), diagnostics(), { now: new Date('2026-12-17T10:00:00Z'), suffix: 'dead01' })
  assert.equal(saveSupportTicket(ticket, broken), false)
  assert.equal(removeSupportTicket(ticket.id, broken), false)
  assert.equal(clearSupportTickets(broken), false)

  const state = new Map([[SUPPORT_TICKET_HISTORY_KEY, '{bad json'], ['other', '[]']])
  const corrupt = { getItem: key => state.get(key) ?? null, setItem: (key, value) => state.set(key, String(value)), removeItem: key => state.delete(key) }
  assert.deepEqual(readSupportTickets(corrupt), [])

  const mixed = JSON.stringify([{ schema_version: 1 }, { schema_version: 1, id: 'RUGO-BUG-20261217-AAAAAA', category: 'bug', title: 'Valid', description: 'A valid description.', steps: [], expected: null, priority: 'normal', status: 'open', created_at: '2026-12-17T10:00:00Z', tags: [], reporter: { signed_in: false, handle: null }, context: {}, agent: { kind: 'code-agent', instructions: [], checks: [] } }])
  state.set(SUPPORT_TICKET_HISTORY_KEY, mixed)
  assert.equal(readSupportTickets(corrupt).length, 1)
})

test('supportTicketRequest sends only server fields and keeps safe context', () => {
  const ticket = buildSupportTicket(draft(), diagnostics(), { now: new Date('2026-12-17T23:30:00Z'), suffix: 'abc123' })
  const payload = supportTicketRequest(ticket)
  assert.deepEqual(Object.keys(payload).sort(), [
    'agent', 'category', 'context', 'created_at', 'description', 'expected', 'id', 'priority', 'reporter', 'schema_version', 'steps', 'title',
  ])
  assert.equal(payload.id, ticket.id)
  assert.equal(payload.reporter.handle, 'alice_1')
  assert.deepEqual(payload.context.progress, ticket.context.progress)
  const text = JSON.stringify(payload)
  assert.ok(!text.includes('@'))
  assert.ok(!/password|token|authorization/i.test(text))
})

test('downloadSupportTicket triggers a JSON download and tolerates missing browser APIs', () => {
  const ticket = buildSupportTicket(draft(), diagnostics(), { now: new Date('2026-12-17T23:30:00Z'), suffix: 'abc123' })
  const clicked = []
  const removed = []
  const revoked = []
  let blobParts = []
  let blobOptions = null
  let appended = false
  const anchor = {
    href: '',
    download: '',
    rel: '',
    click: () => clicked.push(true),
    remove: () => removed.push(true),
  }
  const fakeDocument = {
    createElement: tag => {
      assert.equal(tag, 'a')
      return anchor
    },
    body: { appendChild: node => { assert.equal(node, anchor); appended = true } },
  }
  const fakeURL = {
    createObjectURL: blob => {
      assert.ok(blob)
      return 'blob:rugo-ticket'
    },
    revokeObjectURL: url => revoked.push(url),
  }
  const fakeBlob = (parts, options) => {
    blobParts = parts
    blobOptions = options
    return { parts, options }
  }
  assert.equal(downloadSupportTicket(ticket, { document: fakeDocument, url: fakeURL, createBlob: fakeBlob }), true)
  assert.equal(appended, true)
  assert.equal(anchor.download, 'rugo-ticket-bug-20261217-abc123.json')
  assert.equal(anchor.href, 'blob:rugo-ticket')
  assert.equal(clicked.length, 1)
  assert.equal(removed.length, 1)
  assert.deepEqual(revoked, ['blob:rugo-ticket'])
  assert.deepEqual(blobOptions, { type: 'application/json' })
  assert.deepEqual(JSON.parse(blobParts[0]), ticket)
  assert.equal(downloadSupportTicket(ticket, { document: null, url: fakeURL, createBlob: fakeBlob }), false)
})
