import { LearnPage } from './pages/LearnPage'
import { SoundProvider } from './sound/SoundProvider'
import { AuthProvider } from './auth/AuthProvider'
import './App.css'
function App() { return <AuthProvider><SoundProvider><LearnPage/></SoundProvider></AuthProvider> }
export default App

