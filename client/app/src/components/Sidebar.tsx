import { motion } from 'motion/react'
import { Icon } from './Icon'
import { Mascot } from './Mascot'
import { SoundToggle } from './SoundToggle'
import { SPRING } from '../motion/tokens'
import type { Page } from '../progress'
import { layoutFor, type KeyboardLayoutId } from '../keyboardLayouts.ts'

const items = [{label:'Learn', icon:'home'}, {label:'Practice', icon:'keyboard'}, {label:'Leagues', icon:'trophy'}, {label:'Quests', icon:'target'}, {label:'Profile', icon:'user'}, {label:'Settings', icon:'settings'}] as const

export function Sidebar({page, navigate, keyboardLayout = 'qwerty'}: {page: Page; navigate: (page: Page) => void; keyboardLayout?: KeyboardLayoutId}) {
  const active = page === 'Sprint' ? 'Practice' : page
  return <aside className="sidebar">
    <motion.div className="brand" initial={{opacity:0, y:-8}} animate={{opacity:1, y:0}} transition={{duration:.3, ease:'easeOut'}}>
      <Mascot small/>
      <span>Rugo</span>
    </motion.div>
    <nav aria-label="Main navigation">
      {items.map(({label, icon}, index) => <motion.button
        key={label}
        type="button"
        className={`nav-item ${active === label ? 'active' : ''}`}
        aria-current={active === label ? 'page' : undefined}
        onClick={() => navigate(label)}
        initial={{opacity:0, x:-14}}
        animate={{opacity:1, x:0}}
        transition={{delay:.03 + index*.035, duration:.28, ease:'easeOut'}}
        whileHover={{x:4}}
        whileTap={{scale:.97}}
      >
        {active === label && <motion.span className="nav-pill" layoutId="nav-pill" transition={SPRING.soft} aria-hidden="true" />}
        <span className="nav-item-icon" data-icon={icon}><Icon name={icon} size={26}/></span>
        <span className="nav-item-label">{label}</span>
      </motion.button>)}
    </nav>
    <SoundToggle/>
    <div className="layout"><span>Layout</span><strong>{layoutFor(keyboardLayout).name}</strong></div>
  </aside>
}
