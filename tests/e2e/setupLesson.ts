import type { Page } from '@playwright/test'

// This fixture is local only. Intercept all API traffic before loading the app.
export async function setupLesson(page: Page) {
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
