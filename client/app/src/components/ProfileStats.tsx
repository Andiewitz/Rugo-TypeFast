import { AnimatedNumber } from '../motion/AnimatedNumber'
import type { ProfileWeekStats } from '../profileApi'

export function ProfileStats({ stats, week }: {
  stats: { label: string; value: number }[]
  week?: ProfileWeekStats
}) {
  return <>
    <div className="profile-stat-grid">
      {stats.map(stat => <div className="profile-stat" key={stat.label}>
        <strong><AnimatedNumber value={stat.value}/></strong>
        <span>{stat.label}</span>
      </div>)}
    </div>

    {week && <div className="profile-week">
      <span>This week</span>
      <strong><AnimatedNumber value={week.lessons}/> lessons</strong>
      <strong><AnimatedNumber value={week.xp}/> XP</strong>
      <strong><AnimatedNumber value={week.best_wpm}/> best WPM</strong>
    </div>}
  </>
}
