import { AnimatePresence } from 'motion/react'
import { useAuth } from '../auth/AuthProvider'
import { AuthDialog } from './AuthDialog'

// The dialog is opened by more than the account menu (starting a level while
// signed out), so it lives at the top of the tree and reads its prompt from
// the auth context. AnimatePresence keeps it mounted long enough to animate out.
export function AuthDialogHost() {
  const { prompt, closeAuthPrompt } = useAuth()
  return (
    <AnimatePresence>
      {prompt && <AuthDialog key="auth-dialog" mode={prompt.mode} message={prompt.message} onClose={closeAuthPrompt} />}
    </AnimatePresence>
  )
}
