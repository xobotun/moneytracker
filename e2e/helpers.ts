import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test as base, expect, type Page } from '@playwright/test'

/** 14 Nov 2026, 12:00 in Berlin (11:00 UTC): the fixed "now" of every journey. */
export const NOW = new Date('2026-11-14T11:00:00Z')

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./fixtures/rates/${name}`, import.meta.url)), 'utf8')
const JSON_HEADERS = { 'content-type': 'application/json', 'access-control-allow-origin': '*' }

/**
 * Every request the app makes is answered here: localhost passes through, the rates the app asks
 * for come from `e2e/fixtures/rates/` (invented numbers), and anything else is aborted, so no
 * journey depends on the network or leaves the machine.
 */
export const test = base.extend({
  page: async ({ page, context }, use) => {
    const refused: string[] = []
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin === 'http://localhost:4317') return route.continue()
      const answer = (file: string | null) =>
        file === null
          ? route.fulfill({ status: 404, headers: JSON_HEADERS, body: '{}' })
          : route.fulfill({ status: 200, headers: JSON_HEADERS, body: fixture(file) })
      // The rates repo: .../exchange-rates/main/v1/<bank>/<file>/currencies/<home>.json
      if (url.hostname === 'raw.githubusercontent.com' && url.pathname.includes('/exchange-rates/')) {
        const [, , , , bank, kind, , ] = url.pathname.split('/')
        const isEcb = bank === 'ecb' && url.pathname.endsWith('/currencies/eur.json')
        if (!isEcb) return answer(null)
        return answer(kind === 'years' ? 'eur-year.json' : 'eur-day.json')
      }
      // fawazahmed0: jsDelivr and the Pages mirror, both the EUR file.
      if (
        url.hostname === 'cdn.jsdelivr.net' ||
        url.hostname.endsWith('.currency-api.pages.dev')
      ) {
        return answer('eur-day.json')
      }
      refused.push(url.href)
      return route.abort()
    })
    await page.clock.install({ time: NOW })
    // The look of a new tag (icon, colour) is drawn with Math.random (src/tags/look.ts): seeded, so
    // a baseline picture is the same on every run (mulberry32, as src/test-utils/seededRandom.ts).
    await page.addInitScript(() => {
      let a = 20261114
      Math.random = () => {
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
    })
    await use(page)
    // No request may leave localhost unanswered: a refused one is a journey that needs a fixture.
    expect(refused).toEqual([])
  },
})

export { expect }

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 768

/** Opens a page by its navigation label (the sidebar on a PC, the "Navigation" menu on a phone). */
export async function openPage(page: Page, name: string): Promise<void> {
  if (isPhone(page)) await page.getByRole('button', { name: 'Navigation' }).click()
  await page.getByLabel('Main').getByRole('link', { name }).click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

/** Adds an account on the Accounts page and waits until its row is there. */
export async function addAccount(
  page: Page,
  { name, currency, cash = false }: { name: string; currency: string; cash?: boolean },
): Promise<void> {
  await openPage(page, 'Accounts')
  await page.getByRole('button', { name: /^Add (your first )?account$/i }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New account' })
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Currency').fill(currency)
  await page.getByRole('option', { name: new RegExp(`^${currency}`) }).first().click()
  if (cash) await dialog.getByLabel('Cash').check()
  await dialog.getByRole('button', { name: 'Add account' }).click()
  await expect(page.getByRole('button', { name: `Edit ${name}` })).toBeVisible()
}

interface EntryInput {
  account: string
  /** Typed as in the amount field, e.g. '12.50'. */
  amount: string
  /** A new category is created by its name; the dialog refuses a save without one. Default 'Other'. */
  category?: string
  /** A day, 'YYYY-MM-DD'; today (14 Nov 2026) when left out. */
  day?: string
}

async function addEntry(page: Page, kind: 'Expense' | 'Income', input: EntryInput): Promise<void> {
  await openPage(page, 'Transactions')
  await page.getByRole('button', { name: 'New expense' }).first().click()
  const dialog = page.getByRole('dialog')
  if (kind === 'Income') await dialog.getByRole('button', { name: 'Income' }).click()
  await dialog.getByRole('textbox', { name: /^Amount/ }).fill(input.amount)
  await dialog.getByRole('combobox', { name: 'Account' }).click()
  await page.getByRole('option', { name: input.account, exact: true }).click()
  const category = input.category ?? 'Other'
  await dialog.getByRole('combobox', { name: 'Category' }).fill(category)
  await page.getByRole('option', { name: new RegExp(category) }).click()
  if (input.day !== undefined) {
    // A phone shows the date and time fields only after the When chip is pressed.
    if (isPhone(page)) await dialog.getByRole('button', { name: /^When/ }).click()
    const when = dialog.getByRole('textbox', { name: 'When' })
    await when.fill(input.day)
    await when.blur()
  }
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
}

/** Adds an expense through the transaction dialog (the account is picked by name). */
export const addExpense = (page: Page, input: EntryInput) => addEntry(page, 'Expense', input)

/** Adds an income the same way: a new account starts at zero (ACCT-03.2), so this puts money on it. */
export const addIncome = (page: Page, input: EntryInput) => addEntry(page, 'Income', input)
