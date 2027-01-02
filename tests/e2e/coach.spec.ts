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
  await expect(picker.getByRole('radio', { name: 'Sauria' })).toBeChecked()
  await expect(picker.locator('.crew-story')).toContainText('Rugo says he can’t dance')
  await expect(picker.locator('.crew-spotlight [data-character="Sauria"]')).toHaveClass(/mood-happy/)
  await expect(picker.locator('.crew-spotlight .sauria-bow')).toBeVisible()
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

test('each new coach previews its own gesture and the backdrop discards the choice', async ({ page }) => {
  await setupLesson(page)
  await page.getByRole('button', { name: /Choose your coach/ }).click()
  const scene = page.getByRole('radiogroup', { name: 'Preview a coach' })
  const poses = [
    ['Dai', '.dai-palm', 'dai-wave'],
    ['Pachi', '.pachi-specs', 'pachi-adjust'],
    ['Galileo', '.galileo-front-leg', 'galileo-stride'],
  ]
  for (const [name, part, animation] of poses) {
    await scene.getByRole('radio', { name, exact: true }).check()
    const pose = page.locator('.crew-spotlight').locator(part)
    await expect(pose).toHaveCSS('animation-name', animation)
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  await page.mouse.click(1, 1)
  await expect(scene).toBeHidden()
  await expect(page.getByRole('button', { name: /currently Rugo/ })).toBeFocused()
})

test('all five portraits and the confirm button fit a small phone with motion disabled', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await setupLesson(page)
  await page.getByRole('button', { name: /Choose your coach/ }).click()
  const picker = page.getByRole('dialog', { name: 'Choose your coach' })
  const species = {
    Rugo: 'Rugops', Sauria: 'Saurophaganax', Dai: 'Deinocheirus',
    Pachi: 'Pachycephalosaurus', Galileo: 'Gallimimus',
  }
  await expect(picker.getByRole('radio')).toHaveCount(5)
  for (const [name, dinosaur] of Object.entries(species)) {
    const radio = picker.getByRole('radio', { name, exact: true })
    await expect(radio).toBeInViewport({ ratio: 1 })
    await radio.check()
    await expect(radio).toHaveAccessibleDescription(dinosaur)
    const coach = picker.locator('.crew-spotlight .mascot')
    await expect(coach).toHaveAttribute('data-character', name)
    await expect(coach).toBeInViewport({ ratio: 1 })
    await expect(picker.getByRole('button', { name: /Keep |Learn with / })).toBeInViewport({ ratio: 1 })
    expect(await picker.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
  }
  await picker.getByRole('button', { name: 'Learn with Galileo' }).click()
  await expect(page.getByRole('button', { name: 'Show next Galileo expression' })).toBeVisible()
  await page.getByLabel('Browse chapters').selectOption('1')
  await expect(page.getByRole('button', { name: 'Back to my lesson' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('Galileo turns from the path title toward the lesson instructions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await setupLesson(page)
  await page.getByRole('button', { name: /Choose your coach/ }).click()
  await page.getByRole('radio', { name: 'Galileo' }).check()
  await page.getByRole('button', { name: 'Learn with Galileo' }).click()
  await expect(page.locator('.trail-coach [data-character="Galileo"]')).toHaveCSS('scale', 'none')
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await expect(page.locator('.home-row-coach [data-character="Galileo"]')).toHaveCSS('scale', '-1 1')
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await expect(page.locator('.lesson-coach [data-character="Galileo"]')).toHaveCSS('scale', '-1 1')
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const coachRight = await dialog.locator('.mascot').evaluate(el => el.getBoundingClientRect().right)
  const badgeLeft = await dialog.locator('.dialog-rugo > span').evaluate(el => el.getBoundingClientRect().left)
  expect(badgeLeft).toBeGreaterThan(coachRight)
})

test('a saved coach follows the learner through a round without changing the brand or guest choice', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('rugo-coach-v1') === null) {
      localStorage.setItem('rugo-coach-v1', 'Rugo')
      localStorage.setItem('rugo-coach-v1:learner', 'constructor')
    }
  })
  const { prompts, submissions } = await setupLesson(page)
  const trigger = page.getByRole('button', { name: /Choose your coach/ })
  await expect(trigger).toHaveAccessibleName(/currently Rugo/)
  await trigger.click()
  await page.getByRole('radio', { name: 'Sauria' }).check()
  await page.getByRole('button', { name: 'Learn with Sauria' }).click()
  await expect(trigger).toBeFocused()
  await page.reload()
  await expect(trigger).toHaveAccessibleName(/currently Sauria/)
  expect(await page.evaluate(() => localStorage.getItem('rugo-coach-v1'))).toBe('Rugo')
  await expect(page.locator('.brand .mascot')).toHaveAttribute('data-character', 'Rugo')
  await page.getByRole('button', { name: 'Show next Sauria expression' }).click()
  await expect(page.locator('.trail-coach')).toContainText('You type. I’ll do the dancing!')
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await expect(page.locator('.lesson-wait .rugo-jump .mascot')).toHaveAttribute('data-character', 'Sauria')
  await expect(page.locator('.home-row-coach .mascot')).toHaveAttribute('data-character', 'Sauria')
  await expect(page.locator('.home-row-coach .sauria-bow')).toBeVisible()
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await expect(page.locator('.lesson-coach .mascot')).toHaveAttribute('data-character', 'Sauria')
  await page.keyboard.type(prompts[0], { delay: 45 })
  await expect(page.locator('.round-summary .rugo-jump .mascot')).toHaveAttribute('data-character', 'Sauria')
  await page.getByRole('button', { name: /Start round 2/ }).click()
  await expect(page.getByRole('progressbar', { name: 'Round 2 of 10' })).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog').locator('.mascot')).toHaveAttribute('data-character', 'Sauria')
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
  await page.getByRole('radio', { name: 'Pachi' }).check()
  await page.getByRole('button', { name: 'Learn with Pachi' }).click()
  await expect(page.locator('.trail-coach [data-character="Pachi"]')).toHaveCSS('scale', '-1 1')
  await page.getByRole('button', { name: 'Quests', exact: true }).click()
  await expect(page.locator('.quest-focus [data-character="Pachi"]')).toHaveCSS('scale', '-1 1')
  await page.getByRole('button', { name: 'Learn', exact: true }).click()
  await expect(trigger).toHaveAccessibleName(/currently Pachi/)
  await trigger.click()
  await page.getByRole('radio', { name: 'Rugo' }).check()
  await page.getByRole('button', { name: 'Learn with Rugo' }).click()
  await expect(trigger).toHaveAccessibleName(/currently Rugo/)
})

test('a slow instrument download does not replay old gestures and previews follow the highlighted coach', async ({ page }) => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let downloads = 0
  await page.route('**/*.flac', async route => {
    downloads++
    await pending
    await route.continue()
  })
  await page.addInitScript(() => {
    let bank: AudioBuffer | undefined
    const decode = AudioContext.prototype.decodeAudioData
    AudioContext.prototype.decodeAudioData = async function (bytes) {
      const buffer = await decode.call(this, bytes)
      bank = buffer
      // Chromium can drop one frame resampling 24 kHz to the device rate.
      document.documentElement.dataset.decoded = String(Math.round(buffer.duration * 1000))
      return buffer
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (when, offset, duration) {
      if (bank && this.buffer === bank) {
        const data = document.documentElement.dataset
        data.slots = [data.slots, offset].filter(value => value !== undefined).join(',')
      }
      start.call(this, when, offset, duration)
    }
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { prompts } = await setupLesson(page)
  const root = page.locator('html')
  await page.getByRole('button', { name: /Choose your coach/ }).click()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: 'Sauria' })).toBeChecked()
  await expect.poll(() => downloads).toBe(1)
  release()
  await expect(root).toHaveAttribute('data-decoded', '5000')
  await expect(root).not.toHaveAttribute('data-slots')

  // Replay, keyboard navigation, then pointer selection. Each action should
  // schedule exactly one greeting, even though the active coach is still Rugo.
  await page.getByRole('radio', { name: 'Sauria' }).click()
  await expect(root).toHaveAttribute('data-slots', '0.5,0.5,0.5,1.5')
  await page.keyboard.press('ArrowRight')
  await expect(root).toHaveAttribute('data-slots', /,1,2,1,2$/)
  await page.getByRole('radio', { name: 'Pachi' }).check()
  await expect(root).toHaveAttribute('data-slots', /,2.5,3,2.5,3,2.5,1.5$/)
  await page.getByRole('button', { name: 'Learn with Pachi' }).click()
  await expect(root).toHaveAttribute('data-slots', /,2.5,2.5,1.5$/)
  await page.getByRole('button', { name: /Start level 1: Home row/i }).click()
  await page.getByRole('button', { name: 'Let’s practice' }).click()
  await expect(page.getByRole('textbox')).toBeFocused()
  await root.evaluate(el => { delete el.dataset.slots })
  await page.keyboard.type(prompts[0], { delay: 40 })
  await expect(page.locator('.round-summary')).toBeVisible()
  await expect(root).toHaveAttribute('data-slots', /2.5,3,2.5,3,2.5,1.5,0.5,1.5,4,0,1$/)
  expect(downloads).toBe(1)
})
