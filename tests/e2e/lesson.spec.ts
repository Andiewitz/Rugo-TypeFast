import { expect, test, type Page } from '@playwright/test'

// This fixture is local only. Intercept all API traffic before loading the app.
async function setupLesson(page: Page) {
  const prompts = ['fad sad dad', 'gas sag fad']
  const submissions: string[] = []
  await page.route('**/v1/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/v1/auth/cognito/session') return route.fulfill({ json: {
      access_token: 'fixture', user: { id: 'learner', email: 'learner@example.test', display_name: 'Learner' },
    } })
    if (path === '/v1/progress') return route.fulfill({ json: { edition_id: 'typing-v4', levels: [] } })
    if (path.endsWith('/lessons/c1l1')) return route.fulfill({ json: {
      edition_id: 'typing-v4', level_key: 'c1l1', name: 'Home row',
      chapter_index: 0, level_index: 0, min_wpm: 14, max_mistakes: 5, case_sensitive: false,
      rounds: Array.from({ length: 10 }, (_, i) => prompts[i % 2]),
    } })
    if (path.endsWith('/completions')) submissions.push(path)
    return route.fulfill({ status: 404, json: {} })
  })
  await page.addInitScript(() => {
    const claims = { sub: 'learner', email: 'learner@example.test', exp: Date.now() / 1000 + 600 }
    localStorage.setItem('rugo-identity-token', 'fixture.' + btoa(JSON.stringify(claims)) + '.fixture')
  })
  await page.goto('/')
  return { prompts, submissions }
}

test('a mismatched lesson falls back to bundled rules and prompts together', async ({ page }) => {
  await setupLesson(page)
  await page.route('**/lessons/c1l1*', route => route.fulfill({ json: {
    edition_id: 'typing-v4', level_key: 'c1l2', name: 'Wrong level',
    chapter_index: 0, level_index: 1, min_wpm: 99, max_mistakes: 1, case_sensitive: true,
    rounds: Array(10).fill('wrong prompt'),
  } }))
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await expect(page.locator('.round-preview')).toContainText('14 WPM')
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await expect(page.getByRole('textbox')).toBeFocused()
  await expect(page.locator('#exercise-title')).toContainText('Home row: A to G')
  await expect(page.locator('#lesson-instructions')).not.toContainText('wrong prompt')
})

test('a slow lesson is cancellable and its loading bar respects reduced motion', async ({ page }) => {
  await setupLesson(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/lessons/c1l1*', async route => {
    await pending
    await route.fallback()
  })
  const level = page.getByRole('button', { name: /Start level 1: Home row/i })
  await level.click()
  const bar = page.getByRole('progressbar', { name: /your lesson/i })
  await expect(bar).toBeVisible()
  await expect(bar).not.toHaveAttribute('aria-valuenow')
  const moving = () => bar.evaluate(el => el.getAnimations({ subtree: true }).length > 0)
  await expect.poll(moving).toBe(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(moving).toBe(false)
  await page.getByRole('button', { name: 'Cancel' }).click()
  release()
  await expect(level).toBeVisible()
})

test('passed rounds survive leaving and reopening a lesson', async ({ page }) => {
  const { prompts, submissions } = await setupLesson(page)
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await expect(page.getByRole('textbox')).toBeFocused()
  await page.keyboard.type(prompts[0], { delay: 60 })
  await expect(page.getByRole('button', { name: /Start round 2/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox')).toBeFocused()
  await page.keyboard.type('gas')
  await page.keyboard.press('Escape')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Discard run' }).click()
  await expect(dialog.getByRole('button', { name: 'Keep practicing' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog.getByRole('button', { name: 'Resume lesson' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('textbox')).toBeFocused()
  await expect(page.getByRole('textbox')).toHaveValue('gas')
  await expect(page.getByText(/Timer paused/)).toBeHidden()
  await expect(page.locator('.lesson-stats')).not.toContainText('0:00')
  await page.getByRole('button', { name: 'Close lesson' }).click()
  await dialog.getByRole('button', { name: 'Save & leave' }).click()
  const resume = page.getByRole('button', { name: /Resume round 2/ })
  await expect(resume).toBeVisible()
  await page.reload()
  await resume.click()
  await expect(page.getByRole('textbox')).toHaveValue('')
  await expect(page.getByRole('textbox')).toHaveAccessibleDescription(/Round 2 of 10. Type: gas sag fad/)
  expect(submissions).toEqual([])
})

test('cancelling a profile exit preserves edits and confirming follows the requested page', async ({ page }) => {
  await setupLesson(page)
  await page.route('**/v1/profile', route => route.fulfill({ json: {
    handle: 'learner', display_name: 'Learner', avatar_url: '', visibility: 'private',
    show_on_leaderboard: false, stats: { levels_cleared: 0, lessons: 0, xp: 0, best_wpm: 0 },
  } }))
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  const account = button('Learner')
  await account.press('ArrowDown')
  const profile = page.getByRole('menuitem', { name: 'Profile' })
  await expect(profile).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(account).toBeFocused()
  await account.click()
  await profile.click()
  await button(/Edit profile/).click()
  const name = page.getByLabel('Display name')
  await name.fill('Draft')
  await page.goBack()
  await expect(button('Keep editing')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(name).toHaveValue('Draft')
  await button('Practice').click()
  await button('Discard changes').click()
  await expect(button('Start sprint')).toBeVisible()
})

test('a sprint can be resumed with Escape or ended explicitly', async ({ page }) => {
  await setupLesson(page)
  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  const start = page.getByRole('button', { name: 'Start sprint' })
  await start.click()
  const input = page.getByRole('textbox')
  await input.fill('a')
  const back = page.getByRole('button', { name: 'Back to practice' })
  await back.click()
  await expect(page.getByRole('button', { name: 'Keep typing' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('a')
  const refocus = page.getByRole('button', { name: 'Tap to continue typing' })
  await expect(refocus).toBeHidden()
  await page.getByRole('heading', { name: '60-second sprint' }).click()
  await refocus.click()
  await expect(input).toBeFocused()
  await expect(refocus).toBeHidden()
  await back.click()
  await page.getByRole('button', { name: 'End sprint' }).click()
  await expect(start).toBeVisible()
})

test('immediate typing survives the intro transition and browser Back pauses it', async ({ page }) => {
  await setupLesson(page)
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await page.keyboard.type('fad')
  const input = page.getByRole('textbox')
  await expect(input).toHaveValue('fad')
  await page.goBack()
  await page.getByRole('button', { name: 'Resume lesson' }).click()
  await expect(input).toHaveValue('fad')
  await page.keyboard.type(' sad dad', { delay: 50 })
  await expect(page.getByRole('button', { name: /Start round 2/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('gas')
  await expect(input).toHaveValue('gas')
})

test('browser Back protects the custom draft until explicit discard', async ({ page }) => {
  await setupLesson(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Practice').click()
  await button('Open custom text').click()
  const input = page.getByRole('textbox')
  await input.fill('A draft')
  await page.goBack()
  await button('Keep editing').click()
  await expect(input).toHaveValue('A draft')
  await button('Back to practice').click()
  await button('Discard and leave').click()
  await expect(button('Open custom text')).toBeVisible()
})

test('sprint keeps its word boundaries, handles Back and finishes once under a dialog', async ({ page }) => {
  await page.clock.install()
  await setupLesson(page)
  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  await page.getByRole('button', { name: 'Start sprint' }).click()
  const input = page.getByRole('textbox')
  await expect(input).toBeFocused()
  const words = (await page.locator('#pace-target').textContent())!.split(' ')
  await input.fill(words[0] + ' ' + words[1].slice(1) + ' ' + words[2] + ' ')
  await expect(page.locator('.pace-lines .miss')).toHaveCount(1)
  await page.goBack()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.clock.fastForward(61_000)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Your sprint baseline' })).toBeFocused()
  await page.getByRole('button', { name: 'Retry same text' }).click()
  await expect(input).toBeFocused()
  await expect(page.locator('#pace-target')).toContainText(words.slice(0, 3).join(' '))
})

test('public stats retry respects a profile that became private', async ({ page }) => {
  let visible = true
  await page.route('**/v1/profiles/maya', route => visible
    ? route.fulfill({ json: { handle: 'maya', display_name: 'Maya', avatar_url: '', stats: { unavailable: true } } })
    : route.fulfill({ status: 404, json: { code: 'profile_not_found' } }))
  await page.goto('/u/maya')
  await expect(page.getByRole('heading', { name: 'Maya' })).toBeVisible()
  visible = false
  await page.getByRole('button', { name: 'Retry stats' }).click()
  await expect(page.getByRole('heading', { name: 'Profile not available' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Maya' })).toHaveCount(0)
})

test('privacy changes survive a stats outage and retry only reads the profile', async ({ page }) => {
  await setupLesson(page)
  let owner = { handle: 'maya', display_name: 'Maya', avatar_url: '', visibility: 'public', show_on_leaderboard: false }
  let saves = 0
  let online = false
  await page.route('**/v1/profile', route => {
    if (route.request().method() === 'PATCH') {
      saves++
      owner = { ...owner, ...route.request().postDataJSON() }
    }
    const stats = online
      ? { levels_cleared: 2, lessons: 4, xp: 40, best_wpm: 32, week: { lessons: 2, xp: 20, best_wpm: 29 } }
      : { unavailable: true, levels_cleared: 0, lessons: 0, xp: 0, best_wpm: 0 }
    return route.fulfill({ json: { ...owner, stats } })
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Profile').click()
  await expect(page.getByText('Course stats are temporarily unavailable.')).toBeVisible()
  await expect(page.getByText('No completed lessons yet.')).toHaveCount(0)
  await button('Edit profile').click()
  await page.getByLabel('Visibility').selectOption('private')
  await button('Save profile').click()
  await expect(page.getByText('Profile saved.')).toBeVisible()
  await expect(button('Share link')).toHaveCount(0)
  online = true
  await button('Retry stats').click()
  await expect(page.locator('.record dd').last()).toHaveText('40')
  expect(saves).toBe(1)
  expect(owner.visibility).toBe('private')
})

test('publishing, previewing and withdrawing a profile keep audience boundaries', async ({ page }) => {
  await setupLesson(page)
  const stats = { levels_cleared: 2, lessons: 4, xp: 40, best_wpm: 32, week: { lessons: 2, xp: 20, best_wpm: 29 } }
  let owner = { handle: 'maya', display_name: 'Maya', avatar_url: '', visibility: 'private', show_on_leaderboard: false, stats }
  await page.route('**/v1/profile', route => {
    if (route.request().method() === 'PATCH') owner = { ...owner, ...route.request().postDataJSON() }
    return route.fulfill({ json: owner })
  })
  await page.context().route('**/v1/profiles/maya', route => route.fulfill({ json: {
    handle: 'maya', display_name: 'Maya', avatar_url: '', stats,
  } }))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Profile').click()
  await expect(button('Edit profile')).toBeInViewport()
  await expect(button('Share link')).toHaveCount(0)
  await button('Edit profile').click()
  const check = page.getByLabel('Show me on leaderboards')
  await expect(check).toBeDisabled()
  await page.getByLabel('Visibility').selectOption('public')
  await expect(check).not.toBeChecked()
  await check.check()
  await button('Save profile').click()
  await expect(button('Edit profile')).toBeFocused()
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 768 })
    await expect(button('Share link')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  const popup = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'View as visitor' }).click()
  const visitor = await popup
  await expect(visitor.getByRole('heading', { name: 'Maya' })).toBeVisible()
  await expect(visitor.getByText('Sprint best')).toHaveCount(0)
  await visitor.close()
  await button('Edit profile').click()
  await page.getByLabel('Visibility').selectOption('private')
  await expect(check).not.toBeChecked()
  await button('Save profile').click()
  await expect(button('Share link')).toHaveCount(0)
  await expect(button('Edit profile')).toBeFocused()
})

test('discarding profile edits restores keyboard focus after the dialog closes', async ({ page }) => {
  await setupLesson(page)
  await page.route('**/v1/profile', route => route.fulfill({ json: {
    handle: 'learner', display_name: 'Learner', avatar_url: '', visibility: 'private',
    show_on_leaderboard: false, stats: { levels_cleared: 0, lessons: 0, xp: 0, best_wpm: 0 },
  } }))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Profile').click()
  await button('Edit profile').click()
  await page.getByLabel('Display name').fill('Discard me')
  await page.keyboard.press('Escape')
  await button('Discard changes').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button('Edit profile')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Display name')).toHaveValue('Learner')
})

test('watching a public result is reversible and manual handles disclose their limits', async ({ page }) => {
  await setupLesson(page)
  const me = { handle: 'learner', display_name: 'Learner', xp: 0, best_wpm: 0, lessons: 0, rank: 0, opted_in: false }
  const tomorrow = new Date(Date.now() + 86400000)
  await page.route('**/v1/leagues/daily', route => route.fulfill({ json: {
    day: new Date().toISOString().slice(0, 10), resets_at: tomorrow.toISOString(), me,
    entries: [{ ...me, handle: 'nina', display_name: 'Nina', lessons: 2, rank: 1 }],
  } }))
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
  await button('Leagues').click()
  await button('Watch @nina').click()
  await expect(button('Watch @nina')).toHaveAttribute('aria-pressed', 'true')
  await button(/Watching \(1\)/).click()
  await page.getByLabel('Watch a handle').fill('unverified')
  await button('Watch').click()
  await expect(page.getByText('No public score in today’s top 20')).toBeVisible()
  await button('Remove nina').click()
  await button('Top 20').click()
  await expect(button('Watch @nina')).toHaveAttribute('aria-pressed', 'false')
})

test('small viewports keep the path and practice on screen with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await setupLesson(page)
  const fits = async () => {
    for (const width of [320, 390, 768, 1024]) {
      await page.setViewportSize({ width, height: 768 })
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
  await expect(page.getByLabel('Browse chapters')).toBeVisible()
  await fits()
  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  const start = page.getByRole('button', { name: 'Start sprint' })
  await expect(start).toBeVisible()
  await fits()
  await page.setViewportSize({ width: 390, height: 504 })
  await start.click()
  await expect(page.locator('.pace-lines')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: 'Back to practice' })).toBeInViewport()
  await expect(page.locator('.pace-panel')).toBeVisible()
  expect(await page.locator('.pace-panel').evaluate(el => el.getAnimations({subtree:true}).length)).toBe(0)
})

test('sound starts on interaction, mute cuts scheduled notes and the setting persists', async ({ page }) => {
  await page.addInitScript(() => {
    const record = (state: string) => {
      document.documentElement.dataset.audio = state
    }
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options)
        this.onstatechange = () => record(this.state)
      }
      createOscillator() {
        const osc = super.createOscillator()
        document.documentElement.dataset.notes = String(Number(document.documentElement.dataset.notes || 0) + 1)
        return osc
      }
    }
  })
  await setupLesson(page)
  const root = page.locator('html')
  const mute = page.getByRole('button', { name: 'Mute sound effects' })
  await expect(mute).toBeVisible()
  await expect(root).not.toHaveAttribute('data-notes')
  await page.getByRole('button', { name: 'Show next Rugo expression' }).click()
  await expect(root).toHaveAttribute('data-audio', 'running')
  expect(Number(await root.getAttribute('data-notes'))).toBeGreaterThan(6)
  await mute.click()
  await expect(root).toHaveAttribute('data-audio', 'closed')
  await page.reload()
  const enable = page.getByRole('button', { name: 'Enable sound effects' })
  await expect(enable).toBeVisible()
  await page.getByRole('button', { name: 'Practice', exact: true }).click()
  await expect(root).not.toHaveAttribute('data-notes')
  await enable.click()
  await expect(root).toHaveAttribute('data-audio', 'running')
})

test('an instant lesson still shows a full jump and can be cancelled during the beat', async ({ page }) => {
  await setupLesson(page)
  const start = page.getByRole('button', { name: /Start level 1: Home row/i })
  const response = page.waitForResponse(r => r.url().includes('/lessons/c1l1'))
  await start.click()
  await response
  const bar = page.getByRole('progressbar', { name: /your lesson/i })
  await expect(bar).toBeVisible()
  const jump = page.locator('.lesson-wait .rugo-jump .mascot')
  await expect.poll(() => jump.evaluate(el => el.getAnimations().map(a => (a as CSSAnimation).animationName))).toContain('jump-arc')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(start).toBeVisible()
  await start.click()
  await expect(bar).toBeVisible()
  await page.waitForTimeout(480)
  await expect(bar).toBeVisible()
  await expect(page.getByRole('button', { name: 'Let’s practice' })).toBeVisible()
})

test('a clear celebrates, then Enter launches the next round without running the clock', async ({ page }) => {
  const { prompts } = await setupLesson(page)
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await page.keyboard.type(prompts[0], { delay: 45 })
  await expect(page.locator('.round-summary .rugo-jump')).toBeVisible()
  await expect(page.getByRole('button', { name: /Start round 2/ })).toBeFocused()
  await page.keyboard.press('Enter')
  const bar = page.getByRole('progressbar', { name: 'Round 2 of 10' })
  const input = page.getByRole('textbox')
  await expect(bar).toBeVisible()
  await expect(input).toBeFocused()
  await expect(bar).toBeHidden()
  await expect(page.getByText('0:00')).toBeVisible()
  await page.keyboard.type(prompts[1], { delay: 45 })
  await expect(page.getByRole('button', { name: /Start round 3/ })).toBeFocused()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.keyboard.press('Enter')
  await expect(input).toBeFocused()
  await expect(page.locator('.flight-screen')).toHaveCount(0)
  await page.keyboard.type('f')
  await expect(input).toHaveValue('f')
})

test('key feedback follows actual input, restarts on repeats and respects reduced motion', async ({ page }) => {
  await setupLesson(page)
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  // Record the keystroke targets without depending on the render speed of CI.
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      if (typeof options === 'object' && options.id === 'keystroke') {
        document.body.dataset.played = (document.body.dataset.played || '') + this.getAttribute('data-key')
      }
      return animate.call(this, frames, options)
    }
  })
  await page.keyboard.type('ff')
  await expect(page.locator('body')).toHaveAttribute('data-played', 'ff')
  await page.keyboard.press('Backspace')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.keyboard.type('a')
  await expect(page.getByRole('textbox')).toHaveValue('fa')
  await expect(page.locator('body')).toHaveAttribute('data-played', 'ff')
})

test('a throttled save waits, ignores reconnect noise and reuses the same ID', async ({ page }) => {
  await setupLesson(page)
  await expect(page.getByRole('button', { name: /Start level 1: Home row/i })).toBeVisible()
  const item = { completion_id: 'one', level_key: 'c1l1', stars: 2, wpm: 31, seconds: 40 }
  await page.evaluate(record => localStorage.setItem('rugo-pending-learner', JSON.stringify([record])), item)
  const attempts: { id: string; at: number }[] = []
  await page.route('**/progress/completions', route => {
    attempts.push({ id: route.request().postDataJSON().completion_id, at: Date.now() })
    return attempts.length === 1
      ? route.fulfill({ status: 429, headers: { 'Retry-After': '3', 'Access-Control-Expose-Headers': 'Retry-After' }, json: {} })
      : route.fulfill({ json: {} })
  })
  await page.reload()
  await expect(page.getByText('Too many requests. We’ll retry automatically.')).toBeVisible()
  await page.evaluate(() => { for (let i = 0; i < 4; i++) window.dispatchEvent(new Event('online')) })
  await expect.poll(() => attempts.length).toBe(2)
  expect(attempts.map(attempt => attempt.id)).toEqual(['one', 'one'])
  expect(attempts[1].at - attempts[0].at).toBeGreaterThanOrEqual(2900)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('rugo-pending-learner'))).toBe('[]')
})

test('a busy standing after a confirmed lesson never resubmits the clear', async ({ page }) => {
  test.setTimeout(60_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { prompts } = await setupLesson(page)
  const saves: string[] = []
  await page.route('**/v1/progress/completions', route => {
    saves.push(route.request().postDataJSON().completion_id)
    return route.fulfill({ json: { first_clear: true, xp_awarded: 20 } })
  })
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  await page.route('**/v1/leagues/daily?view=standing', async route => {
    await pause
    await route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: { code: 'league_busy' } })
  })
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  for (let round = 0; round < 10; round++) {
    if (round) await page.getByRole('button', { name: new RegExp(`Start round ${round + 1}\\b`) }).click()
    await expect(page.getByRole('textbox')).toBeFocused()
    await page.keyboard.type(prompts[round % 2], { delay: 35 })
  }
  await expect(page.getByText('Lesson saved. Checking your standing…')).toBeVisible()
  release()
  await expect(page.getByText('Lesson saved. Check the league later for your rank.')).toBeVisible()
  await expect(page.getByText('XP earned', { exact: true })).toBeVisible()
  expect(saves).toHaveLength(1)
  expect(saves[0]).toBeTruthy()
})
