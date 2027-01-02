import { motion } from 'motion/react'
import { Coach } from '../coach/Coach'
import { chapters, lessons } from '../../curriculum'
import { DUR, EASE, SPRING } from '../../motion/tokens'
import './HomeRowIntro.css'

export function ChapterIntro({ lessonIndex, onStart, onClose, preview }: { preview: React.ReactNode; lessonIndex: number; onStart: () => void; onClose: () => void }) {
  const lesson = lessons[lessonIndex]
  const chapterIndex = lesson.chapterIndex
  const chapter = chapters[chapterIndex]
  return <motion.main className="home-row-intro" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, y: -18, scale: .99 }} transition={{ duration: DUR.base, ease: EASE }}>
    <motion.header className="home-row-topbar" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE }}><button type="button" className="home-row-close" aria-label="Close introduction" onClick={onClose}>×</button><span>Chapter {chapterIndex + 1} · Level {lesson.levelIndex + 1} of 5</span></motion.header>
    <div className="home-row-content">
      <motion.aside className="home-row-coach" initial={{ opacity: 0, x: -18 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING.soft, delay: .06 }}><p>{chapter.focus}</p><Coach mood="happy" /></motion.aside>
      <motion.section className="home-row-lesson" aria-labelledby="chapter-intro-title" initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING.soft, delay: .12 }}>
        <p className="home-row-level">Chapter {chapterIndex + 1} · Difficulty {chapter.difficulty}/10</p>
        <h1 id="chapter-intro-title">{lesson.name}</h1>
        <motion.div className="chapter-intro-sample" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE, delay: .18 }}><span>Example round</span><pre>{lesson.text.replaceAll('\t', '⇥').replaceAll('\n', '↵\n')}</pre></motion.div>
        <ol className="home-row-steps">{chapter.tips.map((tip, index) => <motion.li key={tip} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE, delay: .24 + index * .07 }}><span aria-hidden="true">{index + 1}</span><p>{tip}</p></motion.li>)}</ol>
        {preview}
      </motion.section>
    </div>
    <motion.footer className="home-row-actions" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: DUR.base, ease: EASE, delay: .3 }}><div><button type="button" onClick={onClose}>Back to path</button><button type="button" onClick={onStart}>Let’s practice</button></div></motion.footer>
  </motion.main>
}
