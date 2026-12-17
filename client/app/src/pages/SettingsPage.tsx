import { useState } from 'react'
import { motion } from 'motion/react'
import { EASE } from '../motion/tokens'
import { KEYBOARD_LAYOUT_IDS, KEYBOARD_LAYOUTS, readKeyboardLayout, writeKeyboardLayout, type KeyboardLayoutId } from '../keyboardLayouts.ts'
import './SettingsPage.css'

export function SettingsPage({ onLayoutChange }: { onLayoutChange?: (layout: KeyboardLayoutId) => void } = {}) {
  const [layout, setLayout] = useState<KeyboardLayoutId>(() => readKeyboardLayout())
  function choose(next: KeyboardLayoutId) {
    setLayout(next)
    writeKeyboardLayout(next)
    onLayoutChange?.(next)
  }
  return (
    <main className="activity">
      <motion.section className="activity-card info-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <h1>Settings</h1>
        <section className="keyboard-settings" aria-labelledby="keyboard-settings-title">
          <h2 id="keyboard-settings-title">Keyboard layout</h2>
          <p>Changes the on-screen guide and finger hints. Your physical keyboard settings stay the same.</p>
          <div className="keyboard-layout-options" role="radiogroup" aria-label="On-screen keyboard layout">
            {KEYBOARD_LAYOUT_IDS.map(id => <button
              key={id}
              type="button"
              role="radio"
              aria-checked={layout === id}
              className={`keyboard-layout-option ${layout === id ? 'is-selected' : ''}`}
              onClick={() => choose(id)}
            >
              <strong>{KEYBOARD_LAYOUTS[id].name}</strong>
              <span>{KEYBOARD_LAYOUTS[id].description}</span>
            </button>)}
          </div>
        </section>
        <dl className="build-version">
          <dt>Build Version</dt>
          <dd>{__APP_VERSION__}</dd>
        </dl>
      </motion.section>
    </main>
  )
}
