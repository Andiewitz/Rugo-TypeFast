import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  confirmForgotPassword as cognitoConfirmForgotPassword,
  confirmSignUp as cognitoConfirmSignUp,
  createSession,
  forgotPassword as cognitoForgotPassword,
  readIdentity,
  resendConfirmationCode,
  signIn as cognitoSignIn,
  signUp as cognitoSignUp,
  type SessionUser,
} from './cognito'

// The id token is kept on the device so a reload does not sign the user out.
// It is the Cognito token, not a Rugo session: the session is re-created from
// it, which keeps password and identity sign-in on the same path.
const STORAGE_KEY = 'rugo-identity-token'

type Status = 'loading' | 'signed-out' | 'signed-in'

// A prompt is an auth dialog opened by the app rather than the account menu,
// so a blocked action (starting a level) can explain itself in the same form.
export type AuthPrompt = { mode: 'signin' | 'signup'; message?: string }

type AuthContextValue = {
  status: Status
  user: SessionUser | null
  accessToken: string | null
  prompt: AuthPrompt | null
  openAuthPrompt: (mode: 'signin' | 'signup', message?: string) => void
  closeAuthPrompt: () => void
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string) => Promise<void>
  confirmSignUp: (email: string, code: string, password: string) => Promise<void>
  resendCode: (email: string) => Promise<void>
  requestPasswordReset: (email: string) => Promise<void>
  resetPassword: (email: string, code: string, password: string) => Promise<void>
  signOut: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

function readStoredToken(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function storeToken(value: string | null) {
  try {
    if (value) localStorage.setItem(STORAGE_KEY, value)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage is optional; signing in still works for this page view.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [user, setUser] = useState<SessionUser | null>(null)
  const [accessToken, setAccessToken] = useState<string | null>(null)
  const [prompt, setPrompt] = useState<AuthPrompt | null>(null)

  const openAuthPrompt = useCallback((mode: 'signin' | 'signup', message?: string) => {
    setPrompt({ mode, message })
  }, [])
  const closeAuthPrompt = useCallback(() => setPrompt(null), [])

  const establish = useCallback(async (idToken: string) => {
    const session = await createSession(idToken)
    storeToken(idToken)
    setUser(session.user)
    setAccessToken(session.accessToken)
    setStatus('signed-in')
  }, [])

  const signIn = useCallback(
    async (email: string, password: string) => {
      await establish(await cognitoSignIn(email, password))
    },
    [establish],
  )

  const signUp = useCallback(async (email: string, password: string) => {
    await cognitoSignUp(email, password)
  }, [])

  const confirmSignUp = useCallback(
    async (email: string, code: string, password: string) => {
      await cognitoConfirmSignUp(email, code)
      await establish(await cognitoSignIn(email, password))
    },
    [establish],
  )

  const resendCode = useCallback(async (email: string) => {
    await resendConfirmationCode(email)
  }, [])

  const requestPasswordReset = useCallback(async (email: string) => {
    await cognitoForgotPassword(email)
  }, [])

  // A reset does not return tokens, so sign in with the new password right
  // away instead of sending the user back to an empty form.
  const resetPassword = useCallback(
    async (email: string, code: string, password: string) => {
      await cognitoConfirmForgotPassword(email, code, password)
      await establish(await cognitoSignIn(email, password))
    },
    [establish],
  )

  const signOut = useCallback(() => {
    storeToken(null)
    setUser(null)
    setAccessToken(null)
    setPrompt(null)
    setStatus('signed-out')
  }, [])

  // Restore a previous sign-in. The id token lives for an hour; once it has
  // expired there is nothing to exchange, so the user signs in again.
  useEffect(() => {
    const stored = readStoredToken()
    const identity = stored ? readIdentity(stored) : null
    if (!stored || !identity || identity.expiresAt * 1000 < Date.now() + 30_000) {
      storeToken(null)
      setStatus('signed-out')
      return
    }

    let active = true
    establish(stored)
      .catch(() => {
        if (!active) return
        storeToken(null)
        setStatus('signed-out')
      })
    return () => {
      active = false
    }
  }, [establish])

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      accessToken,
      prompt,
      openAuthPrompt,
      closeAuthPrompt,
      signIn,
      signUp,
      confirmSignUp,
      resendCode,
      requestPasswordReset,
      resetPassword,
      signOut,
    }),
    [status, user, accessToken, prompt, openAuthPrompt, closeAuthPrompt, signIn, signUp, confirmSignUp, resendCode, requestPasswordReset, resetPassword, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
