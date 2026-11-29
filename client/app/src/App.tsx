import { MotionConfig } from 'motion/react'
import { LearnPage } from './pages/LearnPage'
import { SoundProvider } from './sound/SoundProvider'
import { AuthProvider } from './auth/AuthProvider'
import { AuthDialogHost } from './components/AuthDialogHost'
import { DUR, EASE } from './motion/tokens'
import './App.css'

function App() {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: DUR.base, ease: EASE }}>
      <AuthProvider>
        <SoundProvider>
          <LearnPage />
          <AuthDialogHost />
        </SoundProvider>
      </AuthProvider>
    </MotionConfig>
  )
}

export default App
