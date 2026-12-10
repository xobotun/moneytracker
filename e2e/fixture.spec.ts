import { expect, test } from './helpers'

// The per-test setup of helpers.ts guards itself: these two specs check the guards, not the app.

test('fixture: a request that leaves localhost makes the test fail', async ({ page }) => {
  test.fail() // passes only when the fixture's "no refused request" assertion fails the test
  await page.goto('/accounts')
  await page.evaluate(() => fetch('https://example.invalid/leak').catch(() => undefined))
})

test('fixture: Math.random is seeded, so a new tag looks the same on every run', async ({
  page,
}) => {
  await page.goto('about:blank') // before the app draws anything
  const first = await page.evaluate(() => [Math.random(), Math.random(), Math.random()])
  expect(first).toEqual(SEEDED)
})

// mulberry32(20261114), the first three draws.
const SEEDED = [0.12950722174718976, 0.38213343149982393, 0.757204532623291]
