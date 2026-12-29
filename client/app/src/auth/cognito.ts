import { apiRequest, rateLimitMessage } from '../apiRetry'
import { apiBaseURL, cognitoClientID, cognitoRegion } from './config'

// AuthError carries the provider's error type so the interface can react to
// the few cases that need a different screen (an unconfirmed address, a wrong
// password) instead of showing a generic failure.
export class AuthError extends Error {
  code: string

  constructor(message: string, code = '') {
    super(message)
    this.name = 'AuthError'
    this.code = code
  }
}

export type SessionUser = { id: string; email: string; displayName: string }
export type Session = { accessToken: string; user: SessionUser }
export type Identity = { subject: string; email: string; name: string; expiresAt: number }

async function cognitoRequest<T>(target: string, body: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`https://cognito-idp.${cognitoRegion}.amazonaws.com/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': `AWSCognitoIdentityProviderService.${target}`,
      },
      body: JSON.stringify(body),
    })
  } catch {
    throw new AuthError('Could not reach the sign-in service. Check your connection and try again.', 'NetworkError')
  }

  const text = await response.text()
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  if (!response.ok) {
    const rawType = typeof data.__type === 'string' ? data.__type : ''
    const code = rawType.split('#').pop() ?? ''
    const message = typeof data.message === 'string' ? data.message : 'That did not work. Try again.'
    throw new AuthError(message, code)
  }
  return data as T
}

export async function signUp(email: string, password: string): Promise<void> {
  // The pool signs users in by email, so the address is the username and the
  // verification mail goes to it automatically.
  await cognitoRequest('SignUp', { ClientId: cognitoClientID, Username: email, Password: password })
}

export async function confirmSignUp(email: string, code: string): Promise<void> {
  await cognitoRequest('ConfirmSignUp', {
    ClientId: cognitoClientID,
    Username: email,
    ConfirmationCode: code.trim(),
  })
}

export async function resendConfirmationCode(email: string): Promise<void> {
  await cognitoRequest('ResendConfirmationCode', { ClientId: cognitoClientID, Username: email })
}

export async function forgotPassword(email: string): Promise<void> {
  await cognitoRequest('ForgotPassword', { ClientId: cognitoClientID, Username: email })
}

export async function confirmForgotPassword(email: string, code: string, password: string): Promise<void> {
  await cognitoRequest('ConfirmForgotPassword', {
    ClientId: cognitoClientID,
    Username: email,
    ConfirmationCode: code.trim(),
    Password: password,
  })
}

export async function signIn(email: string, password: string): Promise<string> {
  const result = await cognitoRequest<{ AuthenticationResult?: { IdToken?: string } }>('InitiateAuth', {
    AuthFlow: 'USER_PASSWORD_AUTH',
    ClientId: cognitoClientID,
    AuthParameters: { USERNAME: email, PASSWORD: password },
  })
  const idToken = result.AuthenticationResult?.IdToken
  if (!idToken) throw new AuthError('Sign-in did not return an identity token.', 'MissingToken')
  return idToken
}

// createSession is the only request that goes to the Rugo service: it turns a
// Cognito id token into the credentials the rest of the app uses.
export async function createSession(idToken: string): Promise<Session> {
  let response: Response
  try {
    response = await apiRequest('session', `${apiBaseURL}/v1/auth/cognito/session`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id_token: idToken }),
    })
  } catch {
    throw new AuthError('Could not reach the Rugo account service. Check your connection and try again.', 'NetworkError')
  }

  const text = await response.text()
  const data = text
    ? (JSON.parse(text) as { access_token?: string; user?: { id?: string; email?: string; display_name?: string }; detail?: string; code?: string })
    : {}

  if (response.status === 429) throw new AuthError(rateLimitMessage(response), 'rate_limited')
  if (!response.ok) {
    throw new AuthError(data.detail || 'The account service rejected this sign-in.', data.code || 'SessionFailed')
  }
  if (!data.access_token || !data.user?.email) {
    throw new AuthError('The account service returned an incomplete session.', 'IncompleteSession')
  }

  return {
    accessToken: data.access_token,
    user: {
      id: data.user.id ?? '',
      email: data.user.email,
      displayName: data.user.display_name || data.user.email.split('@')[0],
    },
  }
}

// readIdentity decodes the payload of an id token without verifying it. The
// signature is checked by the account service; this copy only fills the
// interface and answers "is this token still worth sending".
export function readIdentity(idToken: string): Identity | null {
  const segment = idToken.split('.')[1]
  if (!segment) return null
  try {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const payload = JSON.parse(atob(padded)) as Record<string, unknown>
    const email = typeof payload.email === 'string' ? payload.email : ''
    const subject = typeof payload.sub === 'string' ? payload.sub : ''
    const expiresAt = typeof payload.exp === 'number' ? payload.exp : 0
    if (!email || !subject || !expiresAt) return null
    const name = typeof payload.name === 'string' ? payload.name : ''
    return { subject, email, name, expiresAt }
  } catch {
    return null
  }
}
