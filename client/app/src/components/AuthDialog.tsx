import { useEffect, useState, type FormEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useAuth } from '../auth/AuthProvider'
import { AuthError } from '../auth/cognito'
import { Icon } from './Icon'
import { DUR, EASE, SPRING } from '../motion/tokens'
import './AuthDialog.css'

type Step = 'signin' | 'signup' | 'confirm'

const stepVariants = {
  enter: (direction: number) => ({ opacity: 0, x: direction * 24 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction * -18 }),
}

export function AuthDialog({ mode, message, onClose }: { mode: 'signin' | 'signup'; message?: string; onClose: () => void }) {
  const { signIn, signUp, confirmSignUp, resendCode } = useAuth()
  const [step, setStep] = useState<Step>(mode)
  const [direction, setDirection] = useState(1)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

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

  function reset(next: Step) {
    setDirection(next === 'confirm' ? 1 : next === 'signup' ? 1 : -1)
    setStep(next)
    setError('')
    setNotice('')
    setCode('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || done) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (step === 'signin') {
        await signIn(email.trim(), password)
        setDone(true)
      } else if (step === 'signup') {
        await signUp(email.trim(), password)
        setDirection(1)
        setCode('')
        setStep('confirm')
        setNotice(`We emailed a confirmation code to ${email.trim()}.`)
      } else {
        await confirmSignUp(email.trim(), code, password)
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
        initial={{ opacity: 0, y: 18, scale: .95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: .97 }}
        transition={SPRING.snappy}
      >
        <button type="button" className="auth-close" aria-label="Close" onClick={onClose}>×</button>
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div key={step} className="auth-step" custom={direction} variants={stepVariants} initial="enter" animate="center" exit="exit" transition={{ duration: DUR.quick, ease: EASE }}>
            <h2 id="auth-title">{title}</h2>
            {message && step !== 'confirm' && <p className="auth-message">{message}</p>}
            <p className="auth-lead">
              {step === 'confirm'
                ? 'Enter the six-digit code we sent to your address.'
                : 'Your course progress stays on this device; the account adds a name to it.'}
            </p>

            <form onSubmit={submit}>
              <motion.label className="auth-field" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.quick, ease: EASE, delay: .03 }}>
                <span>Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                  required
                  disabled={step === 'confirm'}
                />
              </motion.label>

              <motion.label className="auth-field" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.quick, ease: EASE, delay: .06 }}>
                <span>{step === 'confirm' ? 'Code' : 'Password'}</span>
                {step === 'confirm' ? (
                  <input
                    type="text"
                    inputMode="numeric"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    autoComplete="one-time-code"
                    required
                  />
                ) : (
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={step === 'signup' ? 'new-password' : 'current-password'}
                    minLength={8}
                    required
                  />
                )}
              </motion.label>

              {error && <motion.p className="auth-error" role="alert" key={error} initial={{ opacity: 0 }} animate={{ opacity: 1, x: [0, -6, 6, -4, 0] }} transition={{ duration: .3, ease: EASE }}>{error}</motion.p>}
              {notice && !error && <motion.p className="auth-notice" role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.quick }}>{notice}</motion.p>}

              <motion.button type="submit" className="auth-submit" disabled={busy || done} whileTap={busy || done ? undefined : { scale: .98 }} transition={SPRING.snappy}>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span key={done ? 'done' : busy ? 'busy' : 'idle'} className="auth-submit-label" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: DUR.instant }}>
                    {done ? <span className="auth-done"><Icon name="check" size={20}/> Signed in</span> : busy ? <span className="auth-busy"><span className="auth-spinner" aria-hidden="true"/> Working…</span> : submitLabel}
                  </motion.span>
                </AnimatePresence>
              </motion.button>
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
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </motion.div>
  )
}
