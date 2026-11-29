import { motion } from 'motion/react'
import { EASE } from '../motion/tokens'
import './SettingsPage.css'

export function SettingsPage() {
  return (
    <main className="activity">
      <motion.section className="activity-card info-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <h1>Settings</h1>
        <dl className="build-version">
          <dt>Build Version</dt>
          <dd>{__APP_VERSION__}</dd>
        </dl>
      </motion.section>
    </main>
  )
}
