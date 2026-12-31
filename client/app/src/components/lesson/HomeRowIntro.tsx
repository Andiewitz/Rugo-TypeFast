import { motion } from 'motion/react'
import { Coach } from '../coach/Coach'
import { HomeRowKeyboard } from './HomeRowKeyboard'
import { DUR, EASE, SPRING } from '../../motion/tokens'
import './HomeRowIntro.css'

const steps = [
  <>Rest your index fingers on <strong>F</strong> and <strong>J</strong>.</>,
  <>Let your other fingers rest on the keys beside them.</>,
  <>Stay relaxed and keep your eyes on the screen, not your hands.</>,
]

export function HomeRowIntro({ onStart, onClose, preview }: { preview: React.ReactNode; onStart: () => void; onClose: () => void }) {
  return <motion.main className="home-row-intro" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -18, scale: .99 }} transition={{ duration: DUR.base, ease: EASE }}>
    <motion.header className="home-row-topbar" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE }}><button type="button" className="home-row-close" aria-label="Close introduction" onClick={onClose}>×</button><span>Chapter 1 · Level 1 of 5</span></motion.header>
    <div className="home-row-content">
      <motion.aside className="home-row-coach" initial={{ opacity: 0, x: -18 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING.soft, delay: .06 }}><p>Psst, feel the little bumps on F and J? That’s your home base.</p><Coach mood="happy" /></motion.aside>
      <motion.section className="home-row-lesson" aria-labelledby="home-row-title" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .12 }}>
        <p className="home-row-level">Chapter 1 · Left hand letters</p>
        <h1 id="home-row-title">Meet your home row</h1>
        <HomeRowKeyboard />
        <ol className="home-row-steps">{steps.map((step, index) => <motion.li key={index} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE, delay: .2 + index * .07 }}><span aria-hidden="true">{index + 1}</span><p>{step}</p></motion.li>)}</ol>
        {preview}
      </motion.section>
    </div>
    <motion.footer className="home-row-actions" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE, delay: .3 }}><div><button type="button" onClick={onClose}>Back to path</button><button type="button" onClick={onStart}>Let’s practice</button></div></motion.footer>
  </motion.main>
}
