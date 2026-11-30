import { motion } from 'motion/react'
import { EASE, SPRING } from '../motion/tokens'
import './LessonLaunch.css'

export type LaunchPoint = { x: number; y: number }

// A circle opens from the control that was pressed, carries the lesson name
// while the preparation screen starts underneath, then hands over.
export function LessonLaunch({ eyebrow, title, detail, origin }: { eyebrow: string; title: string; detail: string; origin: LaunchPoint }) {
  const radius = Math.hypot(
    Math.max(origin.x, window.innerWidth - origin.x),
    Math.max(origin.y, window.innerHeight - origin.y),
  )

  return <motion.div
    className="launch"
    aria-hidden="true"
    initial={{ clipPath: `circle(0px at ${origin.x}px ${origin.y}px)` }}
    animate={{ clipPath: `circle(${radius}px at ${origin.x}px ${origin.y}px)` }}
    exit={{ opacity: 0, scale: 1.03 }}
    transition={{ duration: .5, ease: EASE }}
  >
    <span className="launch-ring launch-ring-one" />
    <span className="launch-ring launch-ring-two" />
    <motion.div
      className="launch-content"
      initial={{ opacity: 0, y: 20, scale: .96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...SPRING.soft, delay: .16 }}
    >
      <span className="launch-eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      <span className="launch-detail">{detail}</span>
      <motion.span className="launch-bar" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: .75, ease: EASE, delay: .28 }} />
    </motion.div>
  </motion.div>
}
