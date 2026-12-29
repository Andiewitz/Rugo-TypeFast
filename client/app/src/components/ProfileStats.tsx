import { AnimatedNumber } from '../motion/AnimatedNumber'
import type { ProfileStats as Stats } from '../profileApi'
import { Icon } from './Icon'

type Props = {
  stats: Stats
  retry: () => void
  refreshing: boolean
}

export function ProfileStats({ stats, retry, refreshing }: Props) {
  if (stats.unavailable) {
    return <section className="identity-card">
      <h2><Icon name="trophy"/>Course record</h2>
      <p role="status">{refreshing ? 'Checking course stats…' : 'Course stats are temporarily unavailable.'}</p>
      <button type="button" className="identity-button" disabled={refreshing} onClick={retry}>Retry stats</button>
    </section>
  }

  const { week } = stats
  return <div className="identity-grid">
    <section className="identity-card record">
      <h2><Icon name="trophy"/>Course record</h2>
      <dl>
        <div><dt>Levels cleared</dt><dd>{stats.levels_cleared}</dd></div>
        <div><dt>Lessons</dt><dd>{stats.lessons}</dd></div>
        <div><dt>Total XP</dt><dd>{stats.xp}</dd></div>
      </dl>
    </section>
    <section className="identity-card speed">
      <h2><Icon name="bolt"/>Best lesson speed</h2>
      {stats.lessons ? <strong><AnimatedNumber value={stats.best_wpm}/> WPM</strong> : <p>No completed lessons yet.</p>}
      {week && <div className="week-note">
        <b>This week</b>
        <p>{week.lessons} {week.lessons === 1 ? 'lesson' : 'lessons'} · {week.xp} XP{week.lessons > 0 && ' · ' + week.best_wpm + ' WPM best'}</p>
      </div>}
    </section>
  </div>
}
