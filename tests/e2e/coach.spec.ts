import { expect, test } from '@playwright/test'
import { setupLesson } from './setupLesson'

test('keyboard preview is reversible and returns focus to Coaches', async ({ page }) => {
  await setupLesson(page)
  const trigger = page.getByRole('button', { name: /Choose your coach/ })
  const picker = page.getByRole('dialog', { name: 'Choose your coach' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(picker.getByRole('radio', { name: 'Rugo' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(picker.getByRole('radio', { name: 'Dai' })).toBeChecked()
  await expect(picker.getByRole('heading', { name: 'Dai' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveAccessibleName(/currently Rugo/)
  await trigger.click()
  await expect(picker.getByRole('radio', { name: 'Rugo' })).toBeChecked()
  await picker.getByRole('radio', { name: 'Sauria' }).check()
  await picker.getByRole('button', { name: 'Close coach picker' }).click()
  await expect(trigger).toBeFocused()
  await expect(page.locator('.trail-coach .mascot')).toHaveAttribute('data-character', 'Rugo')
})

test('all five portraits and the confirm button fit a small phone with motion disabled', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await setupLesson(page)
  await page.getByRole('button', { name: /Choose your coach/ }).click()
  const picker = page.getByRole('dialog', { name: 'Choose your coach' })
  const species = {
    Rugo: 'Rugops', Dai: 'Deinocheirus', Sauria: 'Saurophaganax',
    Pachi: 'Pachycephalosaurus', Galileo: 'Gallimimus',
  }
  await expect(picker.getByRole('radio')).toHaveCount(5)
  for (const [name, dinosaur] of Object.entries(species)) {
    const radio = picker.getByRole('radio', { name, exact: true })
    await expect(radio).toBeInViewport({ ratio: 1 })
    await radio.check()
    await expect(picker.getByText(dinosaur, { exact: true })).toBeVisible()
    await expect(picker.locator('.crew-spotlight .mascot')).toHaveAttribute('data-character', name)
    await expect(picker.getByRole('button', { name: /Keep |Learn with / })).toBeInViewport({ ratio: 1 })
    expect(await picker.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
  }
  await picker.getByRole('button', { name: 'Learn with Galileo' }).click()
  await expect(page.getByRole('button', { name: 'Show next Galileo expression' })).toBeVisible()
  await page.getByLabel('Browse chapters').selectOption('1')
  await expect(page.getByRole('button', { name: 'Back to my lesson' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('a saved coach follows the learner through a round without changing the brand or guest choice', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('rugo-coach-v1') === null) {
      localStorage.setItem('rugo-coach-v1', 'Pachi')
      localStorage.setItem('rugo-coach-v1:learner', 'constructor')
    }
  })
  const { prompts, submissions } = await setupLesson(page)
  const trigger = page.getByRole('button', { name: /Choose your coach/ })
  await expect(trigger).toHaveAccessibleName(/currently Rugo/)
  await trigger.click()
  await page.getByRole('radio', { name: 'Dai' }).check()
  await page.getByRole('button', { name: 'Learn with Dai' }).click()
  await expect(trigger).toBeFocused()
  await page.reload()
  await expect(trigger).toHaveAccessibleName(/currently Dai/)
  expect(await page.evaluate(() => localStorage.getItem('rugo-coach-v1'))).toBe('Pachi')
  await expect(page.locator('.brand .mascot')).toHaveAttribute('data-character', 'Rugo')
  await page.getByRole('button', { name: 'Show next Dai expression' }).click()
  await expect(page.locator('.trail-coach')).toContainText('A little practice grows into a lot!')
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await expect(page.locator('.lesson-wait .rugo-jump .mascot')).toHaveAttribute('data-character', 'Dai')
  await expect(page.locator('.home-row-coach .mascot')).toHaveAttribute('data-character', 'Dai')
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await expect(page.locator('.lesson-coach .mascot')).toHaveAttribute('data-character', 'Dai')
  await page.keyboard.type(prompts[0], { delay: 45 })
  await expect(page.locator('.round-summary .rugo-jump .mascot')).toHaveAttribute('data-character', 'Dai')
  await page.getByRole('button', { name: /Start round 2/ }).click()
  await expect(page.getByRole('progressbar', { name: 'Round 2 of 10' })).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog').locator('.mascot')).toHaveAttribute('data-character', 'Dai')
  expect(submissions).toEqual([])
})

test('unavailable coach storage still allows a session choice and a return to Rugo', async ({ page }) => {
  await page.addInitScript(() => {
    const { getItem, setItem } = Storage.prototype
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('rugo-coach-v1')) throw new DOMException('Blocked', 'SecurityError')
      return getItem.call(this, key)
    }
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('rugo-coach-v1')) throw new DOMException('Full', 'QuotaExceededError')
      setItem.call(this, key, value)
    }
  })
  await setupLesson(page)
  const trigger = page.getByRole('button', { name: /Choose your coach/ })
  await trigger.click()
  await page.getByRole('radio', { name: 'Sauria' }).check()
  await page.getByRole('button', { name: 'Learn with Sauria' }).click()
  await page.getByRole('button', { name: 'Quests', exact: true }).click()
  await expect(page.locator('.quest-focus .mascot')).toHaveAttribute('data-character', 'Sauria')
  await page.getByRole('button', { name: 'Learn', exact: true }).click()
  await expect(trigger).toHaveAccessibleName(/currently Sauria/)
  await trigger.click()
  await page.getByRole('radio', { name: 'Rugo' }).check()
  await page.getByRole('button', { name: 'Learn with Rugo' }).click()
  await expect(trigger).toHaveAccessibleName(/currently Rugo/)
})
