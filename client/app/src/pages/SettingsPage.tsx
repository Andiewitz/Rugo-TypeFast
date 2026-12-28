import { goalMinutes, type OnboardingGoal } from '../onboarding'
import { useState } from 'react'
import { motion } from 'motion/react'
import { EASE } from '../motion/tokens'
import { KEYBOARD_LAYOUT_IDS, KEYBOARD_LAYOUTS, readKeyboardLayout, writeKeyboardLayout, type KeyboardLayoutId } from '../keyboardLayouts.ts'
import './SettingsPage.css'

type SettingsProps = {
  goal: OnboardingGoal
  onGoalChange: (goal: OnboardingGoal) => void
  onLayoutChange: (layout: KeyboardLayoutId) => void
}

export function SettingsPage({ goal, onGoalChange, onLayoutChange }: SettingsProps) {
  const [layout, setLayout] = useState<KeyboardLayoutId>(() => readKeyboardLayout())
  function choose(next: KeyboardLayoutId) {
    setLayout(next)
    writeKeyboardLayout(next)
    onLayoutChange(next)
  }
  return (
    <main className="activity">
      <motion.section className="activity-card info-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .3, ease: EASE }}>
        <h1>Settings</h1>
        <section className="keyboard-settings" aria-labelledby="goal-title">
          <h2 id="goal-title">Daily lesson goal</h2>
          <p>Choose a target for this device. Your lesson history stays the same.</p>
          <div className="goal-options">
            {(['casual','steady','serious'] as const).map(option =>
              <button key={option} className="keyboard-layout-option" aria-pressed={goal === option}
                onClick={() => onGoalChange(option)}>{goalMinutes(option)} min</button>)}
          </div>
        </section>
        <section className="keyboard-settings" aria-labelledby="keyboard-settings-title">
          <h2 id="keyboard-settings-title">Keyboard layout</h2>
          <p>Sets the keyboard guide and finger hints on this device. Your physical keyboard settings stay the same.</p>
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
