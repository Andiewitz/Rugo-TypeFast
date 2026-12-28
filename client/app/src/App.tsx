import { useRef } from 'react'
import { BackGuard } from './pages/useBackGuard'
import { MotionConfig } from 'motion/react'
import { LearnPage } from './pages/LearnPage'
import { PublicProfilePage } from './pages/PublicProfilePage'
import { SoundProvider } from './sound/SoundProvider'
import { AuthProvider } from './auth/AuthProvider'
import { AuthDialogHost } from './components/AuthDialogHost'
import { publicProfileHandle } from './publicProfile'
import { DUR, EASE } from './motion/tokens'
import './App.css'

function App() {
  const guard = useRef(null)
  const publicHandle = publicProfileHandle(window.location.pathname)
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: DUR.base, ease: EASE }}>
      {publicHandle
        ? <PublicProfilePage handle={publicHandle}/>
        : <AuthProvider>
            <SoundProvider>
              <BackGuard value={guard}><LearnPage /></BackGuard>
              <AuthDialogHost />
            </SoundProvider>
          </AuthProvider>}
    </MotionConfig>
  )
}

export default App
