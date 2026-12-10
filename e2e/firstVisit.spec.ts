import { addAccount, addExpense, expect, openPage, test } from './helpers'

test('ACCT-03.2 TXN-01.7 TXN-01.8 first visit: a cash account, a 12.50 € expense, the row and the balance', async ({
  page,
}) => {
  await page.goto('/accounts')
  await addAccount(page, { name: 'Wallet', currency: 'EUR', cash: true })
  // ACCT-03.2: a new account starts at zero.
  await expect(page.getByRole('region', { name: 'Accounts in no group' })).toContainText('0.00')

  await addExpense(page, { account: 'Wallet', amount: '12.50' })

  // TXN-01.8: the row shows under today's header without scrolling.
  const rows = page.getByRole('main')
  await expect(rows).toContainText('12.50')
  await expect(rows.getByRole('listitem').first()).toBeInViewport()

  // TXN-01.7: the balance moved at once.
  await openPage(page, 'Accounts')
  const wallet = page.getByRole('region', { name: 'Accounts in no group' })
  await expect(wallet).toContainText('Wallet')
  await expect(wallet).toContainText(/[−-]12\.50/)
})
