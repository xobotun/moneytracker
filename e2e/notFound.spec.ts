import { expect, test } from './helpers'

test('APP-02.2 an unknown address shows Page not found and leads to Transactions', async ({
  page,
}) => {
  await page.goto('/nothing-lives-here')
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible()
  await expect(page.getByText('There is no page at this address.')).toBeVisible()
  await page.getByRole('link', { name: 'Go to Transactions' }).click()
  await expect(page).toHaveURL(/\/transactions$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
})
