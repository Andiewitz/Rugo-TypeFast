import { Coach } from './coach/Coach'
import './RugoJump.css'

// Mirrored accents leave the face clear through the entire arc.
export function RugoJump() {
  return <div className="rugo-jump" aria-hidden="true">
    <div className="jump-sun"/>
    <div className="jump-shadow"/>
    {[false, true].map(right => <div key={String(right)} className="jump-side">
      <i className="jump-star"/><i className="jump-star"/>
      <i className="jump-ribbon"/><i className="jump-ribbon"/>
      <i className="jump-dust"/><i className="jump-dust"/>
    </div>)}
    <Coach mood="celebrate"/>
  </div>
}
