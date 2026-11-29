import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  confirmSignUp as cognitoConfirmSignUp,
  createSession,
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

type AuthContextValue = {
  status: Status
  user: SessionUser | null
  accessToken: string | null
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string) => Promise<void>
  confirmSignUp: (email: string, code: string, password: string) => Promise<void>
  resendCode: (email: string) => Promise<void>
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

  const signOut = useCallback(() => {
    storeToken(null)
    setUser(null)
    setAccessToken(null)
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
    () => ({ status, user, accessToken, signIn, signUp, confirmSignUp, resendCode, signOut }),
    [status, user, accessToken, signIn, signUp, confirmSignUp, resendCode, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
