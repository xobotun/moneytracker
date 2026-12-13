import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test'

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
  page: async ({ page, context, baseURL }, use) => {
    const refused: string[] = []
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin === new URL(baseURL!).origin) return route.continue()
      const answer = (file: string | null) =>
        file === null
          ? route.fulfill({ status: 404, headers: JSON_HEADERS, body: '{}' })
          : route.fulfill({ status: 200, headers: JSON_HEADERS, body: fixture(file) })
      // The rates repo: .../exchange-rates/main/v1/<bank>/<file>/currencies/<home>.json
      if (
        url.hostname === 'raw.githubusercontent.com' &&
        url.pathname.includes('/exchange-rates/')
      ) {
        // A bank's meta.json: the repo ran for it today (UTC), so it counts (RATES-04.13).
        const meta = /^\/[^/]+\/exchange-rates\/main\/v1\/([a-z]+)\/meta\.json$/.exec(url.pathname)
        if (meta) {
          const body = { provider: meta[1], last_date: NOW.toISOString().slice(0, 10) }
          return route.fulfill({ status: 200, headers: JSON_HEADERS, body: JSON.stringify(body) })
        }
        const m =
          /^\/[^/]+\/exchange-rates\/main\/v1\/([a-z]+)\/(years\/\d{4}|latest|\d{4}-\d{2}-\d{2})\/currencies\/([a-z]+)\.json$/.exec(
            url.pathname,
          )
        if (!m) throw new Error(`e2e fixture: unexpected rates-repo URL ${url.href}`)
        const [, bank, file, home] = m
        if (bank !== 'ecb' || home !== 'eur') return answer(null)
        return answer(file!.startsWith('years/') ? 'eur-year.json' : 'eur-day.json')
      }
      // fawazahmed0: jsDelivr and the Pages mirror, both the EUR file.
      if (url.hostname === 'cdn.jsdelivr.net' || url.hostname.endsWith('.currency-api.pages.dev')) {
        return answer('eur-day.json')
      }
      refused.push(url.href)
      return route.abort()
    })
    // On the context, so a second tab (context.newPage()) has the same clock and the same seed.
    await context.clock.install({ time: NOW })
    // The look of a new tag (icon, colour) is drawn with Math.random (src/tags/look.ts): seeded, so
    // a baseline picture is the same on every run (mulberry32, as src/test-utils/seededRandom.ts).
    await context.addInitScript(() => {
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
  await page
    .getByRole('button', { name: /^Add (your first )?account$/i })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: 'New account' })
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Currency').fill(currency)
  await page
    .getByRole('option', { name: new RegExp(`^${currency}`) })
    .first()
    .click()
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

/** The accessible name of the category option for `category`: the whole name, so "Food" never picks "Food & Drinks". */
export function categoryOptionName(category: string): RegExp {
  const escaped = category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^(Create “)?${escaped}(”|,|$)`)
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
  // One run in four on a loaded machine lost the typed text to the autocomplete: type again. Each
  // failed attempt is logged and the retry gives up after about 5 s, so a real failure shows soon.
  let attempt = 0
  await expect(async () => {
    attempt += 1
    try {
      await dialog.getByRole('combobox', { name: 'Category' }).fill(category)
      // The typed query's results must be on screen before one is picked.
      const option = page.getByRole('option', { name: categoryOptionName(category) })
      await expect(option).toBeVisible({ timeout: 2000 })
      await option.click({ timeout: 2000 })
    } catch (error) {
      console.warn(`category step, attempt ${attempt} failed: ${String(error).split('\n')[0]}`)
      throw error
    }
  }).toPass({ timeout: 5_000 })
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

/** A request to `api.github.com` that the stub received, for a journey to look at. */
export interface StubbedGitHubRequest {
  method: string
  path: string
}

/** The requests the stub saw, and those it refused because the journey did not expect them. */
export type StubbedGitHubLog = StubbedGitHubRequest[] & { unexpected: StubbedGitHubRequest[] }

/**
 * What a repository without the sync branch answers to `method` `path`, or null for a request no
 * journey expects. (A repository with no commit at all answers 409 instead, and the sync stops
 * with the advice to add a first commit: MTKR-284.)
 */
export function stubGitHubAnswer(
  method: string,
  path: string,
): { status: number; body: unknown } | null {
  const repo = '/repos/example/stub-data/git/'
  if (method === 'GET' && path === `${repo}refs/heads/main`) {
    return { status: 404, body: { message: 'Not Found' } } // no branch yet
  }
  if (
    method === 'POST' &&
    /^(blobs|trees|commits|refs)$/.test(path.slice(repo.length)) &&
    path.startsWith(repo)
  ) {
    return { status: 201, body: { sha: '0123456789abcdef0123456789abcdef01234567' } }
  }
  return null
}

/**
 * Makes the GitHub sync provider answer as a repository without the sync branch would, with no network: routes
 * `api.github.com` on the context (so every tab of it), answering the branch as missing, and a
 * blob, tree, commit and branch creation as made. Any other method or path is refused with a 599
 * and listed in `unexpected`, which a journey asserts empty. Returns the requests seen, in order.
 * Pair it with `selectStubGitHub` on the Settings page, which types invented credentials.
 */
export async function useStubGitHub(context: BrowserContext): Promise<StubbedGitHubLog> {
  const seen = Object.assign([] as StubbedGitHubRequest[], {
    unexpected: [] as StubbedGitHubRequest[],
  })
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': '*',
    'content-type': 'application/json',
  }
  await context.route('https://api.github.com/**', async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const entry = { method: request.method(), path: new URL(request.url()).pathname }
    const answer = stubGitHubAnswer(entry.method, entry.path)
    if (answer === null) {
      seen.unexpected.push(entry)
      return route.fulfill({ status: 599, headers: cors, body: '{"message":"unexpected request"}' })
    }
    seen.push(entry)
    return route.fulfill({
      status: answer.status,
      headers: cors,
      body: JSON.stringify(answer.body),
    })
  })
  return seen
}

/** Goes to Settings, picks GitHub and types invented credentials (the stub answers for them). */
export async function selectStubGitHub(page: Page): Promise<void> {
  await page.goto('/settings') // a phone has no Settings link in its menu, only in the header
  await page.getByLabel('GitHub', { exact: true }).check()
  // Exact: a getByLabel match is any aria-label holding the word, and the disabled "Create a
  // token" button's reads "… (enter the repository first)".
  await page.getByLabel('Repository', { exact: true }).fill('example/stub-data')
  await page.getByLabel('Repository', { exact: true }).blur()
  await page.getByLabel('Token (PAT)').fill('stub-token-not-real')
  await page.getByLabel('Token (PAT)').blur()
}
