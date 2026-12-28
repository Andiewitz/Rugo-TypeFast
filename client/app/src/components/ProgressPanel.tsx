import { goalMinutes, type OnboardingGoal } from '../onboarding'
import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from './Icon'
import { AccountMenu } from './AccountMenu'
import { AnimatedNumber } from '../motion/AnimatedNumber'
import { SPRING } from '../motion/tokens'
import type { Page, Progress } from '../progress'
import { streakSummary } from '../streak.ts'
import { dayBoundarySummary, addDays, dayKeyToDate } from '../dayBoundary.ts'
import { NextAchievementCard } from './Achievements'
import './ProgressPanel.css'

export function ProgressPanel({progress, navigate, goal, start, pending}: {pending: boolean; start: () => void; goal:OnboardingGoal; progress:Progress; navigate:(page:Page)=>void}) {
  const streakState = streakSummary(progress.dates)
  const boundaries = dayBoundarySummary()
  const count = streakState.current
  const stats = [{icon:'fire', value: count, label:'STREAK'}, {icon:'bolt', value: progress.xp, label:'TOTAL XP'}, {icon:'star', value: progress.bestWpm, label:'BEST LESSON WPM'}] as const
  const minutes = goalMinutes(goal)
  const percent = Math.min(100, progress.todaySeconds / (minutes * 60) * 100)
  const seconds = Math.min(minutes * 60, Math.floor(progress.todaySeconds))
  const elapsed = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  const weekday = dayKeyToDate(boundaries.utcDay)!.getUTCDay()
  const monday = addDays(boundaries.utcDay, -(weekday + 6) % 7)
  const [xpFlash, setXpFlash] = useState(false)
  const previousXp = useRef(progress.xp)
  useEffect(() => {
    if (progress.xp > previousXp.current) {
      setXpFlash(true)
      const timer = window.setTimeout(() => setXpFlash(false), 900)
      previousXp.current = progress.xp
      return () => window.clearTimeout(timer)
    }
    previousXp.current = progress.xp
  }, [progress.xp])

  return <aside className="progress-panel" aria-label="Your progress">
    <AccountMenu onOpenProfile={()=>navigate('Profile')}/>
    <div className="stats">{stats.map((stat, index) => <motion.div className={`stat card ${stat.label === 'TOTAL XP' && xpFlash ? 'stat-flash' : ''}`} key={stat.label} initial={{opacity:0, y:12}} animate={{opacity:1, y:0}} transition={{delay:.05 + index*.06, duration:.3, ease:'easeOut'}} whileHover={{y:-3}}>
      <div><span className="stat-icon"><Icon name={stat.icon} size={20} className={stat.icon}/></span><strong><AnimatedNumber value={stat.value}/></strong></div>
      <span>{stat.label}</span>
    </motion.div>)}</div>
    <section className="card streak"><div className="card-heading"><h2>{count} day streak</h2><span>THIS WEEK</span></div><div className="week">{['M','T','W','T','F','S','S'].map((day,i) => {
      const key = addDays(monday, i)
      const done = progress.dates.includes(key)
      const isToday = key === boundaries.utcDay
      return <div className="day" key={i}>
        <motion.div className={`day-circle ${done ? 'done' : isToday ? 'today' : ''}`} initial={{ scale: .6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...SPRING.bouncy, delay: .15 + i * .035 }}>
          {done ? <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ ...SPRING.bouncy, delay: .2 + i * .035 }}><Icon name="check" size={18}/></motion.span> : isToday ? <Icon name="fire" size={16} className="fire"/> : null}
        </motion.div>
        <span>{day}</span>
      </div>
    })}</div>
      <div className={`streak-status ${streakState.atRisk ? 'is-risk' : streakState.todayDone ? 'is-safe' : ''}`} role="status">
        <p>{pending ? 'Streak awaiting confirmation.' : streakState.message}</p>
        {!streakState.todayDone && <button type="button" className="streak-status-button" onClick={start}>{streakState.atRisk ? 'Practice now' : 'Start a lesson'}</button>}
      </div>
    </section>
    <section className="card goals">
      <h2>Daily lesson goal</h2>
      <p className="goals-note">Time spent in completed lessons</p>
      <div className="goal">
        <div><span>{percent === 100 ? 'Goal met!' : 'Lesson time'}</span><span>{elapsed} / {minutes}:00</span></div>
        <div className="progress-track" role="progressbar" aria-label="Daily lesson time" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
          <div className={percent === 100 ? 'progress-fill green' : 'progress-fill'} style={{width:percent+'%'}}/>
        </div>
      </div>
      <details>
        <summary>More goals &amp; reset times</summary>
        <div className="goal"><div><span>Hit 40 WPM once</span><span>{progress.todayBest >= 40 ? 'Done' : '0 / 1'}</span></div></div>
        <div className="goal"><div><span>Finish 3 lessons</span><span>{Math.min(3,progress.todayLessons)} / 3</span></div></div>
        <p className="goals-boundary">Streaks, goals, leagues and quests reset in {boundaries.utcResetIn} at midnight UTC.</p>
      </details>
    </section>
    <NextAchievementCard input={{ lessons: progress.lessons, completed: progress.completed, bestWpm: progress.bestWpm, xp: progress.xp, streak: count }}/>
  </aside>
}
