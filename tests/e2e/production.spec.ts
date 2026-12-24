import { expect, test } from '@playwright/test'

// Make public reads from the deployed page so browser CORS rules apply.
// The app can silently fall back to bundled drills when the learning DB is down.
test('the deployed app can load the published course and first lesson', async ({ page }) => {
  const api = process.env.SMOKE_API_URL
  if (!api) throw new Error('SMOKE_API_URL is required for remote smoke tests')
  await page.goto('/')
  const lesson = await page.evaluate(async base => {
    async function read(path: string) {
      const response = await fetch(base + path, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
      if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status)
      return response.json()
    }
    const course = await read('/v1/courses/current')
    const key = course.chapters?.[0]?.levels?.[0]?.key
    if (!course.edition_id || !key) throw new Error('Published course has no first level')
    const detail = await read('/v1/courses/' + encodeURIComponent(course.edition_id) + '/lessons/' + encodeURIComponent(key))
    return { edition: course.edition_id, key, detail }
  }, api)
  expect(lesson.detail.edition_id).toBe(lesson.edition)
  expect(lesson.detail.level_key).toBe(lesson.key)
  expect(lesson.detail.rounds).toHaveLength(10)
  for (const line of lesson.detail.rounds) expect(line).toMatch(/\S/)
})
