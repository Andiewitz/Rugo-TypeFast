import { goalMinutes, readOnboarding } from '../onboarding'
import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Icon } from './Icon'
import { AccountMenu } from './AccountMenu'
import { AnimatedNumber } from '../motion/AnimatedNumber'
import { SPRING } from '../motion/tokens'
import { todayKey, type Page, type Progress } from '../progress'
import { streakSummary } from '../streak.ts'
import { dayBoundarySummary } from '../dayBoundary.ts'
import { NextAchievementCard } from './Achievements'
import './ProgressPanel.css'

export function ProgressPanel({progress, navigate}: {progress:Progress; navigate:(page:Page)=>void}) {
  const streakState = streakSummary(progress.dates)
  const boundaries = dayBoundarySummary()
  const count = streakState.current
  const stats = [{icon:'fire', value: count, label:'STREAK'}, {icon:'bolt', value: progress.xp, label:'TOTAL XP'}, {icon:'star', value: progress.bestWpm, label:'BEST WPM'}] as const
  const minutes = goalMinutes(readOnboarding()?.goal ?? 'steady')
  const goals = [{label:`Type for ${minutes} minutes`, value:`${Math.min(minutes,Math.floor(progress.todaySeconds/60))} / ${minutes}`, percent:Math.min(100,progress.todaySeconds/(minutes*60)*100)}, {label:'Hit 40 WPM once', value:progress.todayBest>=40?'Done':'0 / 1', percent:progress.todayBest>=40?100:0}, {label:'Finish 3 lessons', value:`${Math.min(3,progress.todayLessons)} / 3`, percent:Math.min(100,progress.todayLessons/3*100)}]
  const now = new Date(); const monday = new Date(now); monday.setDate(now.getDate() - (now.getDay() + 6) % 7)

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
      const d = new Date(monday); d.setDate(monday.getDate() + i)
      const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
      const done = progress.dates.includes(key)
      const isToday = key === todayKey()
      return <div className="day" key={i}>
        <motion.div className={`day-circle ${done ? 'done' : isToday ? 'today' : ''}`} initial={{ scale: .6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...SPRING.bouncy, delay: .15 + i * .035 }}>
          {done ? <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ ...SPRING.bouncy, delay: .2 + i * .035 }}><Icon name="check" size={18}/></motion.span> : isToday ? <Icon name="fire" size={16} className="fire"/> : null}
        </motion.div>
        <span>{day}</span>
      </div>
    })}</div>
      <div className={`streak-status ${streakState.atRisk ? 'is-risk' : streakState.todayDone ? 'is-safe' : ''}`} role="status">
        <p>{streakState.message}</p>
        {!streakState.todayDone && <button type="button" className="streak-status-button" onClick={() => navigate('Learn')}>{streakState.atRisk ? 'Practice now' : 'Start a lesson'}</button>}
      </div>
    </section>
    <section className="card goals"><h2>Daily goals</h2><p className="goals-note">Completed lessons count toward your goals.</p><p className="goals-boundary">Local day {boundaries.localLabel} · resets in {boundaries.localResetIn}. Leagues and quests use UTC · resets in {boundaries.utcResetIn}.</p>{goals.map(goal => <div className={`goal ${goal.percent === 100 ? 'goal-complete' : ''}`} key={goal.label}><div><span>{goal.label}</span><span className={goal.percent === 100 ? 'done-text' : ''}>{goal.value}{goal.percent === 100 && <motion.span className="goal-check" aria-hidden="true" initial={{ scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={SPRING.bouncy}>✓</motion.span>}</span></div><div className="progress-track" role="progressbar" aria-label={goal.label} aria-valuenow={Math.round(goal.percent)} aria-valuemin={0} aria-valuemax={100}><motion.div className={goal.percent === 100 ? 'progress-fill green' : 'progress-fill'} style={{ width: '100%', transformOrigin: 'left center' }} initial={{ scaleX: 0 }} animate={{ scaleX: goal.percent / 100 }} transition={SPRING.soft}/></div></div>)}</section>
    <NextAchievementCard input={{ lessons: progress.lessons, completed: progress.completed, bestWpm: progress.bestWpm, xp: progress.xp, streak: count }}/>
    <motion.section className="card league" initial={{opacity:0, y:14}} animate={{opacity:1, y:0}} transition={{delay:.28, duration:.3, ease:'easeOut'}} whileHover={{y:-2}}><div className="league-info"><Icon name="shield" size={44} className="shield"/><div><h2>Leagues</h2><p>{progress.todayLessons === 0 ? "No lessons today yet. Play to enter today's league." : `${progress.todayLessons} lesson${progress.todayLessons === 1 ? '' : 's'} today. See where you stand.`}</p></div></div><motion.button type="button" className="league-button" onClick={()=>navigate('Leagues')} whileHover={{scale:1.02}} whileTap={{scale:.97}}>VIEW LEAGUE</motion.button></motion.section>
  </aside>
}
