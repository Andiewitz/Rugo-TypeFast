import { useEffect, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useAuth } from '../auth/AuthProvider'
import { AuthError } from '../auth/cognito'
import { PASSWORD_RULES, passwordIsValid } from '../auth/password'
import { Icon } from './Icon'
import { DUR, EASE, SPRING } from '../motion/tokens'
import './AuthDialog.css'

type Step = 'signin' | 'signup' | 'confirm' | 'forgot' | 'reset'

const stepVariants = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 24 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction * -18 }),
}

const RESEND_SECONDS = 30

function EyeIcon({ hidden }: { hidden: boolean }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6z"/>
    <circle cx="12" cy="12" r="2.6"/>
    {hidden && <path d="M4 20 20 4"/>}
  </svg>
}

function PasswordRules({ value }: { value: string }) {
  return <ul className="auth-rules" aria-label="Password requirements">
    {PASSWORD_RULES.map(rule => {
      const met = rule.test(value)
      return <li key={rule.key} className={met ? 'is-met' : ''}>
        <span className="auth-rule-mark" aria-hidden="true">{met ? '✓' : '•'}</span>
        <span>{rule.label}</span>
        <span className="screen-reader-only">{met ? ' met' : ' not met'}</span>
      </li>
    })}
  </ul>
}

export function AuthDialog({ mode, message, onClose }: { mode: 'signin' | 'signup'; message?: string; onClose: () => void }) {
  const { signIn, signUp, confirmSignUp, resendCode, requestPasswordReset, resetPassword } = useAuth()
  const [step, setStep] = useState<Step>(mode)
  const [direction, setDirection] = useState(1)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [resendIn, setResendIn] = useState(0)

  const needsPassword = step === 'signup' || step === 'reset'
  const passwordOk = !needsPassword || passwordIsValid(password)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    if (!done) return
    const timer = window.setTimeout(onClose, 700)
    return () => window.clearTimeout(timer)
  }, [done, onClose])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = window.setInterval(() => setResendIn(value => Math.max(0, value - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [resendIn])

  function reset(next: Step) {
    setDirection(next === 'signin' || next === 'forgot' ? -1 : 1)
    setStep(next)
    setError('')
    setNotice('')
    setCode('')
    setShowPassword(false)
  }

  function sentCodeNotice(target: string) {
    setResendIn(RESEND_SECONDS)
    setNotice(`Code sent to ${target}. It can take a minute; check the spam folder too.`)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || done) return
    if (needsPassword && !passwordOk) {
      setError('Your password does not meet the requirements below yet.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (step === 'signin') {
        await signIn(email.trim(), password)
        setDone(true)
      } else if (step === 'signup') {
        await signUp(email.trim(), password)
        setDirection(1)
        setCode('')
        setStep('confirm')
        sentCodeNotice(email.trim())
      } else if (step === 'confirm') {
        await confirmSignUp(email.trim(), code, password)
        setDone(true)
      } else if (step === 'forgot') {
        await requestPasswordReset(email.trim())
        setDirection(1)
        setCode('')
        setStep('reset')
        sentCodeNotice(email.trim())
      } else {
        await resetPassword(email.trim(), code, password)
        setDone(true)
      }
    } catch (cause) {
      const authError = cause instanceof AuthError ? cause : null
      if (step === 'signin' && authError?.code === 'UserNotConfirmedException') {
        setDirection(1)
        setStep('confirm')
        setNotice(`Confirm ${email.trim()} with the code we emailed you.`)
      } else if (step === 'signup' && authError?.code === 'UsernameExistsException') {
        setDirection(-1)
        setStep('signin')
        setError('That email already has an account. Log in instead.')
      } else if (authError?.code === 'CodeMismatchException') {
        setError('That code does not match. Check the email and try again.')
      } else if (authError?.code === 'ExpiredCodeException') {
        setError('That code has expired. Send a new one and try again.')
      } else if (authError?.code === 'LimitExceededException' || authError?.code === 'TooManyRequestsException') {
        setError('Too many attempts. Wait a minute before trying again.')
      } else {
        setError(authError?.message || 'Something went wrong. Try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    if (busy || resendIn > 0) return
    setBusy(true)
    setError('')
    try {
      if (step === 'reset') await requestPasswordReset(email.trim())
      else await resendCode(email.trim())
      sentCodeNotice(email.trim())
    } catch (cause) {
      setError(cause instanceof AuthError ? cause.message : 'Could not send the code. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const title = step === 'confirm' ? 'Confirm your email' : step === 'signup' ? 'Create your account' : step === 'forgot' ? 'Reset your password' : step === 'reset' ? 'Choose a new password' : 'Log in'
  const submitLabel = step === 'confirm' ? 'Confirm and log in' : step === 'signup' ? 'Create account' : step === 'forgot' ? 'Send reset code' : step === 'reset' ? 'Save and log in' : 'Log in'
  const lead = step === 'confirm' ? 'Enter the code we emailed you.' : step === 'signup' ? 'We will email a code to confirm the address.' : step === 'forgot' ? 'Enter the email on your account and we will send a reset code.' : step === 'reset' ? `Choose a new password for ${email.trim()}.` : 'Use the email and password from your account.'
  const describePassword = needsPassword ? 'auth-password-rules' : undefined

  return (
    <motion.div
      className="auth-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: DUR.quick }}
    >
      <motion.div
        className="auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        initial={{ opacity: 0, y: 24, scale: .89 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: .95, transition: { duration: DUR.instant } }}
        transition={{ ...SPRING.bouncy, damping: 23, opacity: { duration: DUR.quick } }}
      >
        <button type="button" className="auth-close" aria-label="Close" onClick={onClose}>×</button>
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div key={step} className="auth-step" custom={direction} variants={stepVariants} initial="enter" animate="center" exit="exit" transition={{ duration: DUR.quick, ease: EASE }}>
            <h2 id="auth-title">{title}</h2>
            {message && (step === 'signin' || step === 'signup') && <p className="auth-message">{message}</p>}
            <p className="auth-lead">{lead}</p>

            <form onSubmit={submit} noValidate>
              {(step === 'signin' || step === 'signup' || step === 'forgot') && (
                <label className="auth-field">
                  <span>Email</span>
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    inputMode="email"
                    autoFocus
                    required
                  />
                </label>
              )}

              {(step === 'confirm' || step === 'reset') && <p className="auth-recipient">Code sent to <strong>{email.trim()}</strong></p>}

              {(step === 'confirm' || step === 'reset') && (
                <label className="auth-field">
                  <span>{step === 'reset' ? 'Reset code' : 'Confirmation code'}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    autoComplete="one-time-code"
                    autoFocus
                    required
                  />
                </label>
              )}

              {(step === 'signin' || step === 'signup' || step === 'reset') && (
                <label className="auth-field">
                  <span>{step === 'reset' ? 'New password' : 'Password'}</span>
                  <span className="auth-input-wrap">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete={step === 'signin' ? 'current-password' : 'new-password'}
                      minLength={step === 'signin' ? undefined : 12}
                      aria-describedby={describePassword}
                      required
                    />
                    <button
                      type="button"
                      className="auth-reveal"
                      onClick={() => setShowPassword(value => !value)}
                      aria-pressed={showPassword}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      title={showPassword ? 'Hide password' : 'Show password'}
                    >
                      <EyeIcon hidden={showPassword}/>
                    </button>
                  </span>
                </label>
              )}

              {needsPassword && <div id="auth-password-rules"><PasswordRules value={password}/></div>}

              {error && <motion.p className="auth-error" role="alert" key={error} initial={{ opacity: 0 }} animate={{ opacity: 1, x: [0, -6, 6, -4, 0] }} transition={{ duration: .3, ease: EASE }}>{error}</motion.p>}
              {notice && !error && <motion.p className="auth-notice" role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.quick }}>{notice}</motion.p>}

              <motion.button type="submit" className="auth-submit" disabled={busy || done || !passwordOk} whileTap={busy || done || !passwordOk ? undefined : { scale: .98 }} transition={SPRING.snappy}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span key={done ? 'done' : busy ? 'busy' : 'idle'} className="auth-submit-label" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: DUR.instant }}>
                    {done ? <span className="auth-done"><Icon name="check" size={20}/> Signed in</span> : busy ? <span className="auth-busy"><span className="auth-spinner" aria-hidden="true"/> Working…</span> : submitLabel}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
            </form>

            {step === 'signin' && <div className="auth-links"><button type="button" onClick={() => reset('forgot')}>Forgot password?</button><button type="button" onClick={() => reset('signup')}>New here? Create an account</button></div>}
            {step === 'signup' && <div className="auth-links"><button type="button" onClick={() => reset('signin')}>Already have an account? Log in</button></div>}
            {step === 'forgot' && <div className="auth-links"><button type="button" onClick={() => reset('signin')}>Back to log in</button></div>}
            {(step === 'confirm' || step === 'reset') && <div className="auth-links">
              <button type="button" onClick={resend} disabled={busy || resendIn > 0}>{resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}</button>
              <button type="button" onClick={() => reset('signin')}>Back to log in</button>
            </div>}
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </motion.div>
  )
}
