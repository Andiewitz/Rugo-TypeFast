import { useAuth } from '../auth/AuthProvider'
import { AuthDialog } from './AuthDialog'

// The dialog is opened by more than the account menu (starting a level while
// signed out), so it lives at the top of the tree and reads its prompt from
// the auth context.
export function AuthDialogHost() {
  const { prompt, closeAuthPrompt } = useAuth()
  if (!prompt) return null
  return <AuthDialog mode={prompt.mode} message={prompt.message} onClose={closeAuthPrompt} />
}
