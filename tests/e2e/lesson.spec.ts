import { expect, test } from '@playwright/test'

// This fixture is local only. Intercept all API traffic before loading the app.
test('passed rounds survive leaving and reopening a lesson', async ({ page }) => {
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
