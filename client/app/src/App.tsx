import { MotionConfig } from 'motion/react'
import { LearnPage } from './pages/LearnPage'
import { SoundProvider } from './sound/SoundProvider'
import { AuthProvider } from './auth/AuthProvider'
import { AuthDialogHost } from './components/AuthDialogHost'
import './App.css'
function App() { return <MotionConfig reducedMotion="user"><AuthProvider><SoundProvider><LearnPage/><AuthDialogHost/></SoundProvider></AuthProvider></MotionConfig> }
export default App
