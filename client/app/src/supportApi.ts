import { apiBaseURL } from './auth/config'
import { supportTicketRequest, type SupportTicket } from './support.ts'

/**
 * Send a support ticket to the API so it is emailed to the support inbox.
 * Returns false when the network, API, or email queue is unavailable; the
 * downloaded JSON file still works as a manual fallback.
 */
export async function sendSupportTicket(ticket: SupportTicket): Promise<boolean> {
  try {
    const response = await fetch(`${apiBaseURL}/v1/support/tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(supportTicketRequest(ticket)),
    })
    return response.ok
  } catch {
    return false
  }
}
