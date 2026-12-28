import { expect, test } from '@playwright/test'

test('a guest can finish the warm-up and type a custom exercise', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })

  await page.goto('/')
  await button('Get started').click()
  for (const key of ['F', 'J', 'F', 'J']) {
    await expect(page.getByRole('status')).toContainText('Press ' + key)
    await page.keyboard.press(key.toLowerCase())
  }
  await button('Continue').click()
  await button(/new to typing/i).click()
  await expect(page.getByRole('textbox')).toBeFocused()
  await page.keyboard.type('fx')
  await expect(page.getByRole('status')).toContainText('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('j jf')
  await button('Choose my goal').click()
  await button(/quick warm-up/i).click()
  await button('Set my goal').click()
  await button('Explore my path').click()
  await expect(button(/Start level 1: Home row/i)).toBeVisible()
  await button('Practice').click()
  await button('Open custom text').click()
  const sentence = 'the quick brown fox jumps'
  await page.getByLabel('Your practice text').fill(sentence)
  await button('Start custom practice').click()
  await expect(page.getByRole('textbox')).toBeFocused()
  await page.keyboard.type(sentence, { delay: 35 })
  await expect(page.getByRole('heading', { name: 'Custom practice complete' })).toBeVisible()
  await expect(page.getByText('100%', { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})
