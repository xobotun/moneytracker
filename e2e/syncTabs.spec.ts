import { expect, selectStubGitHub, test, useStubGitHub } from './helpers'
import type { Page } from '@playwright/test'

const LOCK = 'moneytracker-sync'
const ANOTHER_TAB = 'Another tab is syncing. Try again when it finishes.'

/** Holds the sync lock from this page until the page closes, and waits until the browser says so. */
async function holdLock(page: Page): Promise<void> {
  // Awaiting the request itself would never resolve: it settles only when the lock is released.
  await page.evaluate((name) => {
    void navigator.locks.request(name, () => new Promise(() => {}))
  }, LOCK)
  await page.waitForFunction(
    async (name) => (await navigator.locks.query()).held?.some((l) => l.name === name) ?? false,
    LOCK,
  )
}

test('SYNC-03.2 a second tab does not sync while the first holds the lock', async ({
  page,
  context,
}) => {
  const requests = await useStubGitHub(context)
  await page.goto('/settings')
  await holdLock(page)

  const tabB = await context.newPage()
  await tabB.goto('/transactions')
  await selectStubGitHub(tabB)
  await tabB.getByRole('button', { name: 'Sync now' }).click()
  await expect(tabB.getByText(ANOTHER_TAB)).toBeVisible()
  expect([...requests]).toEqual([]) // nothing reached the repository
  expect(requests.unexpected).toEqual([])
})

test('SYNC-03.2 closing the tab that held the lock lets the other sync', async ({
  page,
  context,
}) => {
  const requests = await useStubGitHub(context)
  await page.goto('/settings')
  await holdLock(page)

  const tabB = await context.newPage()
  await tabB.goto('/transactions')
  await selectStubGitHub(tabB)
  await tabB.getByRole('button', { name: 'Sync now' }).click()
  await expect(tabB.getByText(ANOTHER_TAB)).toBeVisible()

  await page.close() // the browser releases the lock of a closed tab
  await expect(tabB.getByText(ANOTHER_TAB)).toBeVisible() // shown until the next press
  await tabB.getByRole('button', { name: 'Sync now' }).click()
  await expect.poll(() => requests.length).toBeGreaterThan(0)
  await expect(tabB.getByText(ANOTHER_TAB)).toBeHidden() // the message goes away on the next press
  expect(requests.unexpected).toEqual([])
})
