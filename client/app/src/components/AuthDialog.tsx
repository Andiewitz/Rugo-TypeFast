import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { AuthError } from '../auth/cognito'
import './AuthDialog.css'

type Step = 'signin' | 'signup' | 'confirm'

export function AuthDialog({ mode, message, onClose }: { mode: 'signin' | 'signup'; message?: string; onClose: () => void }) {
  const { signIn, signUp, confirmSignUp, resendCode } = useAuth()
  const [step, setStep] = useState<Step>(mode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  function reset(next: Step) {
    setStep(next)
    setError('')
    setNotice('')
    setCode('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (step === 'signin') {
        await signIn(email.trim(), password)
        onClose()
      } else if (step === 'signup') {
        await signUp(email.trim(), password)
        setCode('')
        setStep('confirm')
        setNotice(`We emailed a confirmation code to ${email.trim()}.`)
      } else {
        await confirmSignUp(email.trim(), code, password)
        onClose()
      }
    } catch (cause) {
      const authError = cause instanceof AuthError ? cause : null
      if (step === 'signin' && authError?.code === 'UserNotConfirmedException') {
        setStep('confirm')
        setNotice(`Confirm ${email.trim()} with the code we emailed you.`)
      } else if (step === 'signup' && authError?.code === 'UsernameExistsException') {
        setStep('signin')
        setError('That email already has an account. Log in instead.')
      } else {
        setError(authError?.message || 'Something went wrong. Try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await resendCode(email.trim())
      setNotice(`We sent another code to ${email.trim()}.`)
    } catch (cause) {
      setError(cause instanceof AuthError ? cause.message : 'Could not resend the code. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const title = step === 'confirm' ? 'Confirm your email' : step === 'signup' ? 'Create your account' : 'Log in'
  const submitLabel = step === 'confirm' ? 'Confirm and log in' : step === 'signup' ? 'Create account' : 'Log in'

  return (
    <div className="auth-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-title">
        <button type="button" className="auth-close" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="auth-title">{title}</h2>
        {message && step !== 'confirm' && <p className="auth-message">{message}</p>}
        <p className="auth-lead">
          {step === 'confirm'
            ? 'Enter the six-digit code we sent to your address.'
            : 'Your course progress stays on this device; the account adds a name to it.'}
        </p>

        <form onSubmit={submit}>
          <label className="auth-field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
              disabled={step === 'confirm'}
            />
          </label>

          {step === 'confirm' ? (
            <label className="auth-field">
              <span>Code</span>
              <input
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                autoComplete="one-time-code"
                required
              />
            </label>
          ) : (
            <label className="auth-field">
              <span>Password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={step === 'signup' ? 'new-password' : 'current-password'}
                minLength={8}
                required
              />
            </label>
          )}

          {error && <p className="auth-error" role="alert">{error}</p>}
          {notice && !error && <p className="auth-notice" role="status">{notice}</p>}

          <button type="submit" className="auth-submit" disabled={busy}>
            {busy ? 'Working…' : submitLabel}
          </button>
        </form>

        {step === 'confirm' ? (
          <div className="auth-links">
            <button type="button" onClick={resend} disabled={busy}>Resend code</button>
            <button type="button" onClick={() => reset('signin')}>Back to log in</button>
          </div>
        ) : (
          <div className="auth-links">
            <button type="button" onClick={() => reset(step === 'signin' ? 'signup' : 'signin')}>
              {step === 'signin' ? 'New here? Create an account' : 'Already have an account? Log in'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
