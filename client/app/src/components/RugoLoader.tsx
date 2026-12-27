import { Mascot } from './Mascot'
import './RugoLoader.css'

export function RugoLoader({ label }: { label: string }) {
  return <div className="rugo-loader" role="status">
    <div className="loader-stage" aria-hidden="true">
      <Mascot small mood="happy"/>
      <div className="loader-keys">
        {Array.from('RUGO', letter => <kbd key={letter}>{letter}</kbd>)}
      </div>
    </div>
    <div className="loader-track" role="progressbar" aria-label={label}>
      <div className="loader-runner"/>
    </div>
    <span>{label}</span>
  </div>
}
