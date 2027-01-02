import { usePressFeedback } from './motion/usePressFeedback'
import { useState } from 'react'
import { BackGuard, createBackGuard } from './pages/useBackGuard'
import { MotionConfig } from 'motion/react'
import { CoachProvider } from './components/coach/Coach'
import { LearnPage } from './pages/LearnPage'
import { PublicProfilePage } from './pages/PublicProfilePage'
import { SoundProvider } from './sound/SoundProvider'
import { AuthProvider } from './auth/AuthProvider'
import { AuthDialogHost } from './components/AuthDialogHost'
import { publicProfileHandle } from './publicProfile'
import { DUR, EASE } from './motion/tokens'
import './App.css'

function App() {
  usePressFeedback()
  const [guard] = useState(createBackGuard)
  const publicHandle = publicProfileHandle(window.location.pathname)
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: DUR.base, ease: EASE }}>
      {publicHandle
        ? <PublicProfilePage handle={publicHandle}/>
        : <AuthProvider>
            <CoachProvider>
              <SoundProvider>
                <BackGuard value={guard}><LearnPage /></BackGuard>
                <AuthDialogHost />
              </SoundProvider>
            </CoachProvider>
          </AuthProvider>}
    </MotionConfig>
  )
}

export default App
