import { addAccount, addIncome, expect, openPage, test } from './helpers'

test('ACCT-07.1 ACCT-07.23 a typed 123.79 € on a wallet holding 150.00 € makes a −26.21 € difference', async ({
  page,
}) => {
  await page.goto('/accounts')
  await addAccount(page, { name: 'Wallet', currency: 'EUR', cash: true })
  // ACCT-03.2: a new account starts at zero, so the 150.00 € comes in as an income.
  await addIncome(page, { account: 'Wallet', amount: '150' })

  // A correction is the new-transaction dialog's fourth kind (MTKR-313); Wallet, the last used.
  await openPage(page, 'Transactions')
  await page.getByRole('button', { name: 'New expense' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Correction' }).click()
  await dialog.getByLabel('I have').fill('123.79')
  await dialog.getByLabel('I have').blur()

  await expect(dialog).toContainText(/The app has\s*150\.00/)
  await expect(dialog).toContainText(/[−-]26\.21/)

  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await openPage(page, 'Accounts')
  await expect(page.getByRole('region', { name: 'Accounts in no group' })).toContainText('123.79')
})
