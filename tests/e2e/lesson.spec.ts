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
  await page.getByRole('dialog').getByRole('button', { name: 'Save & leave' }).click()
  const resume = page.getByRole('button', { name: /Resume round 2/ })
  await expect(resume).toBeVisible()
  await page.reload()
  await resume.click()
  await expect(page.getByRole('textbox')).toHaveValue('')
  await expect(page.getByRole('textbox')).toHaveAccessibleDescription(/Round 2 of 10. Type: gas sag fad/)
  expect(submissions).toEqual([])
})
