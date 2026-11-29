import { LearnPage } from './pages/LearnPage'
import { SoundProvider } from './sound/SoundProvider'
import { AuthProvider } from './auth/AuthProvider'
import { AuthDialogHost } from './components/AuthDialogHost'
import './App.css'
function App() { return <AuthProvider><SoundProvider><LearnPage/><AuthDialogHost/></SoundProvider></AuthProvider> }
export default App

