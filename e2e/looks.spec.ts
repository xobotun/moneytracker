import { addAccount, addExpense, expect, openPage, test } from './helpers'

// The look of two pages at phone and PC width (design §3.6). The baselines live in
// e2e/__screenshots__/ per platform and project; new ones are made with `--update-snapshots` and
// need Pavel's look before they stand.
test('the Transactions and Accounts pages with two accounts and three expenses', async ({
  page,
}) => {
  await page.goto('/accounts')
  await addAccount(page, { name: 'Wallet', currency: 'EUR', cash: true })
  await addAccount(page, { name: 'Giro', currency: 'EUR' })
  await addExpense(page, { account: 'Wallet', amount: '12.50', category: 'Food', day: '2026-11-14' })
  await addExpense(page, { account: 'Giro', amount: '48.90', category: 'Groceries', day: '2026-11-13' })
  await addExpense(page, { account: 'Wallet', amount: '5.20', category: 'Food', day: '2026-11-12' })

  await openPage(page, 'Transactions')
  await expect(page.getByRole('main')).toContainText('48.90')
  await expect(page).toHaveScreenshot('transactions.png', { animations: 'disabled' })

  await openPage(page, 'Accounts')
  await expect(page.getByRole('main')).toContainText('Giro')
  await expect(page).toHaveScreenshot('accounts.png', { animations: 'disabled' })
})
