import { useMemo, useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { Icon } from '../components/Icon'
import { copyText, readCachedHandle } from '../share.ts'
import { streakSummary } from '../streak.ts'
import { EASE, SPRING } from '../motion/tokens'
import type { Progress } from '../progress'
import type { KeyboardLayoutId } from '../keyboardLayouts.ts'
import {
  TICKET_CATEGORIES,
  TICKET_CATEGORY_META,
  buildSupportTicket,
  downloadSupportTicket,
  filterSupportTickets,
  readSupportTickets,
  removeSupportTicket,
  saveSupportTicket,
  serializeSupportTicket,
  supportTicketCounts,
  validateTicketDraft,
  type SupportTicket,
  type TicketCategory,
  type TicketDiagnostics,
  type TicketDraft,
  type TicketField,
  type TicketPriority,
} from '../support.ts'
import { sendSupportTicket } from '../supportApi.ts'
import './SupportPage.css'

type Filter = TicketCategory | 'all'

const CATEGORY_ICONS: Record<TicketCategory, 'bug' | 'lightbulb' | 'user'> = {
  bug: 'bug',
  feature: 'lightbulb',
  account: 'user',
}

const PRIORITY_LABELS: Record<TicketPriority, string> = { low: 'Low', normal: 'Normal', high: 'High' }

const EMPTY_FORM: TicketDraft = {
  category: 'bug',
  title: '',
  description: '',
  steps: '',
  expected: '',
  priority: 'normal',
}

function supportsStorage(): boolean {
  try {
    const key = 'rugo-support-storage-check'
    localStorage.setItem(key, '1')
    localStorage.removeItem(key)
    return true
  } catch {
    return false
  }
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function SupportPage({ progress, signedIn, keyboardLayout }: {
  progress: Progress
  signedIn: boolean
  keyboardLayout?: KeyboardLayoutId
}) {
  const [form, setForm] = useState<TicketDraft>(EMPTY_FORM)
  const [errors, setErrors] = useState<Partial<Record<TicketField, string>>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const [noticeError, setNoticeError] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [tickets, setTickets] = useState<SupportTicket[]>(() => readSupportTickets())
  const [storageAvailable, setStorageAvailable] = useState(() => supportsStorage())
  const [copyNotice, setCopyNotice] = useState<string | null>(null)
  const [deliveryNotice, setDeliveryNotice] = useState<string | null>(null)
  const deliveryAttempt = useRef(0)

  const counts = useMemo(() => supportTicketCounts(tickets), [tickets])
  const visible = useMemo(() => filterSupportTickets(tickets, filter), [tickets, filter])

  function update<K extends keyof TicketDraft>(field: K, value: TicketDraft[K]) {
    setForm(old => ({ ...old, [field]: value }))
    setErrors(old => {
      if (!old[field]) return old
      const next = { ...old }
      delete next[field]
      return next
    })
    setNotice(null)
  }

  function diagnostics(): TicketDiagnostics {
    return {
      appVersion: __APP_VERSION__,
      page: 'Support',
      route: window.location.pathname,
      userAgent: navigator.userAgent,
      locale: navigator.language,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      signedIn,
      handle: signedIn ? readCachedHandle() : null,
      storageAvailable,
      keyboardLayout: keyboardLayout ?? null,
      progress: {
        completed: progress.completed,
        lessons: progress.lessons,
        bestWpm: progress.bestWpm,
        xp: progress.xp,
        streak: streakSummary(progress.dates).current,
        todayLessons: progress.todayLessons,
      },
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const check = validateTicketDraft(form)
    if (!check.ok) {
      setErrors(check.errors)
      setNotice(null)
      return
    }
    const ticket = buildSupportTicket(form, diagnostics())
    const downloaded = downloadSupportTicket(ticket)
    const saved = saveSupportTicket(ticket)
    // Keep the new ticket in memory even when browser storage is blocked.
    setTickets(old => [ticket, ...old.filter(item => item.id !== ticket.id)].slice(0, 20))
    if (!saved) setStorageAvailable(false)
    setForm(old => ({ ...EMPTY_FORM, category: old.category }))
    setErrors({})
    setCopyNotice(null)
    if (downloaded && saved) {
      setNoticeError(false)
      setNotice(`Ticket ${ticket.id} downloaded as JSON and saved on this device.`)
    } else if (downloaded) {
      setNoticeError(false)
      setNotice(`Ticket ${ticket.id} downloaded as JSON. Browser storage is blocked, so history is temporary.`)
    } else if (saved) {
      setNoticeError(true)
      setNotice(`Ticket ${ticket.id} was saved, but the download was blocked. Use Download JSON below.`)
    } else {
      setNoticeError(true)
      setNotice(`Ticket ${ticket.id} is ready, but this browser blocked both the download and local history.`)
    }
    const attempt = ++deliveryAttempt.current
    setDeliveryNotice(`Sending a copy of ${ticket.id} to Rugo support...`)
    void sendSupportTicket(ticket).then(sent => {
      if (deliveryAttempt.current !== attempt) return
      setDeliveryNotice(sent
        ? `Sent ${ticket.id} to Rugo support.`
        : 'Email delivery is unavailable. Share the downloaded JSON file with support.')
    })
  }

  function downloadAgain(ticket: SupportTicket) {
    const ok = downloadSupportTicket(ticket)
    setNoticeError(!ok)
    setNotice(ok ? `Downloaded ${ticket.id}.` : `The browser blocked the download for ${ticket.id}. Check download settings and try again.`)
  }

  async function copyTicket(ticket: SupportTicket) {
    const copied = await copyText(serializeSupportTicket(ticket))
    setNoticeError(false)
    setNotice(copied ? `Copied ${ticket.id} JSON.` : `Could not copy ${ticket.id}. Use Download JSON instead.`)
  }

  function removeTicket(ticket: SupportTicket) {
    removeSupportTicket(ticket.id)
    setTickets(old => old.filter(item => item.id !== ticket.id))
    setCopyNotice(null)
    deliveryAttempt.current += 1
    setDeliveryNotice(null)
    setNoticeError(false)
    setNotice(`Removed ${ticket.id} from this device.`)
  }

  function toggleCopyNotice() {
    setCopyNotice(copyNotice ? null : 'Tickets contain no email, password, or access token. Review the text before you share the file.')
  }

  const showSteps = form.category !== 'feature'
  const showExpected = form.category !== 'account'

  return <main className="activity support-page">
    <motion.section className="activity-card support-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
      <header className="support-head">
        <div>
          <span className="support-eyebrow">Help · Support tickets</span>
          <h1>Support</h1>
          <p>Report a bug, ask for a feature, or describe an account issue. Pick a category and get a ready-to-share JSON ticket for an AI agent.</p>
        </div>
        <div className="support-head-badge" aria-hidden="true"><Icon name="help" size={26}/></div>
      </header>

      <section className="support-privacy" aria-labelledby="support-privacy-title">
        <div className="support-privacy-head">
          <strong id="support-privacy-title">Private by default</strong>
          <button type="button" className="support-text-button" onClick={toggleCopyNotice} aria-expanded={copyNotice !== null}>What is included?</button>
        </div>
        <p>Submitting a ticket downloads the JSON file and emails a copy to Rugo support. The file includes safe app context and agent instructions. It never includes your email, password, access token, or request headers.</p>
        {copyNotice && <p className="support-privacy-detail">{copyNotice}</p>}
        {!storageAvailable && <p className="support-storage-warning" role="status">Browser storage is blocked. Downloads still work, but ticket history will not persist after you close this page.</p>}
      </section>

      <form className="support-form" onSubmit={submit} noValidate>
        <fieldset className="support-categories">
          <legend>Ticket category</legend>
          <div className="support-category-grid" role="radiogroup" aria-label="Ticket category">
            {TICKET_CATEGORIES.map(category => <button
              key={category}
              type="button"
              role="radio"
              aria-checked={form.category === category}
              className={`support-category ${form.category === category ? 'is-selected' : ''} is-${category}`}
              onClick={() => update('category', category)}
            >
              <span className="support-category-icon" aria-hidden="true"><Icon name={CATEGORY_ICONS[category]} size={20}/></span>
              <span>
                <strong>{TICKET_CATEGORY_META[category].label}</strong>
                <small>{TICKET_CATEGORY_META[category].description}</small>
              </span>
            </button>)}
          </div>
          {errors.category && <p className="support-field-error" role="alert">{errors.category}</p>}
        </fieldset>

        <label className="support-field" htmlFor="support-title">Title
          <input id="support-title" value={form.title} onChange={event => update('title', event.target.value)} maxLength={140} placeholder="A short summary of the problem or request" aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? 'support-title-error' : undefined}/>
        </label>
        {errors.title && <p id="support-title-error" className="support-field-error" role="alert">{errors.title}</p>}

        <label className="support-field" htmlFor="support-description">Description
          <textarea id="support-description" value={form.description} onChange={event => update('description', event.target.value)} rows={4} maxLength={2100} placeholder="Tell us what happened or what you need. Do not include passwords, tokens, or private account details." aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? 'support-description-error' : undefined}/>
        </label>
        {errors.description && <p id="support-description-error" className="support-field-error" role="alert">{errors.description}</p>}

        {showSteps && <label className="support-field" htmlFor="support-steps">{form.category === 'bug' ? 'Steps to reproduce' : 'What did you try?'}
          <textarea id="support-steps" value={form.steps} onChange={event => update('steps', event.target.value)} rows={3} maxLength={1550} placeholder={form.category === 'bug' ? 'One step per line. Include the screen and what you clicked.' : 'One thing per line. Include any messages you saw.'} aria-invalid={Boolean(errors.steps)}/>
        </label>}
        {errors.steps && <p className="support-field-error" role="alert">{errors.steps}</p>}

        {showExpected && <label className="support-field" htmlFor="support-expected">{form.category === 'bug' ? 'Expected behavior' : 'What should it do?'}
          <input id="support-expected" value={form.expected} onChange={event => update('expected', event.target.value)} maxLength={550} placeholder={form.category === 'bug' ? 'What did you expect to happen?' : 'Describe the result you want.'} aria-invalid={Boolean(errors.expected)}/>
        </label>}
        {errors.expected && <p className="support-field-error" role="alert">{errors.expected}</p>}

        <div className="support-form-row">
          <label className="support-field support-priority" htmlFor="support-priority">Priority
            <select id="support-priority" value={form.priority} onChange={event => update('priority', event.target.value as TicketPriority)} aria-invalid={Boolean(errors.priority)}>
              {(Object.keys(PRIORITY_LABELS) as TicketPriority[]).map(priority => <option key={priority} value={priority}>{PRIORITY_LABELS[priority]}</option>)}
            </select>
          </label>
          <div className="support-form-actions">
            <button type="submit" className="support-primary">Create & download JSON</button>
          </div>
        </div>
        {errors.priority && <p className="support-field-error" role="alert">{errors.priority}</p>}

        {notice && <p className={`support-notice ${noticeError ? 'is-error' : ''}`} role={noticeError ? 'alert' : 'status'}>{notice}</p>}
        {deliveryNotice && <p className="support-notice" role="status">{deliveryNotice}</p>}
      </form>

      <section className="support-history" aria-labelledby="support-history-title">
        <header className="support-history-head">
          <div>
            <span className="support-eyebrow">Local history</span>
            <h2 id="support-history-title">Your tickets</h2>
          </div>
          <span className="support-history-count">{tickets.length} saved</span>
        </header>
        <div className="support-filters" role="tablist" aria-label="Filter tickets by category">
          {(['all', ...TICKET_CATEGORIES] as Filter[]).map(item => <button
            key={item}
            type="button"
            role="tab"
            aria-selected={filter === item}
            className={`support-filter ${filter === item ? 'is-active' : ''}`}
            onClick={() => setFilter(item)}
          >
            {item === 'all' ? 'All' : TICKET_CATEGORY_META[item].label} <span>{counts[item]}</span>
          </button>)}
        </div>

        {visible.length === 0
          ? <div className="support-empty">
              <span aria-hidden="true"><Icon name="target" size={24}/></span>
              <p>{tickets.length === 0 ? 'No tickets yet. Your first ticket will download as JSON and appear here.' : `No ${TICKET_CATEGORY_META[filter as TicketCategory].label.toLowerCase()} tickets yet. Choose another filter or create one above.`}</p>
            </div>
          : <div className="support-ticket-list">
              {visible.map((ticket, index) => <motion.article
                key={ticket.id}
                className={`support-ticket is-${ticket.category}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING.soft, delay: Math.min(index * 0.03, 0.18) }}
              >
                <div className="support-ticket-main">
                  <div className="support-ticket-meta">
                    <span className={`support-ticket-category is-${ticket.category}`}>{ticket.category_label}</span>
                    <span className="support-ticket-priority">{PRIORITY_LABELS[ticket.priority]}</span>
                    <span>{formatDate(ticket.created_at)}</span>
                  </div>
                  <h3>{ticket.title}</h3>
                  <p className="support-ticket-id">{ticket.id}</p>
                </div>
                <div className="support-ticket-actions">
                  <button type="button" className="support-ticket-primary" onClick={() => downloadAgain(ticket)}>Download JSON</button>
                  <button type="button" className="support-ticket-secondary" onClick={() => void copyTicket(ticket)}>Copy JSON</button>
                  <button type="button" className="support-ticket-secondary support-ticket-remove" onClick={() => removeTicket(ticket)}>Remove</button>
                </div>
              </motion.article>)}
            </div>}
      </section>
    </motion.section>
  </main>
}
