import { useAccountsStore } from '@/stores/accounts'
import { useLayoutStore } from '@/stores/layout'
import { amountPieces } from './waitWords'

/**
 * A MoneyLover offer's label ("Changed in MoneyLover: 3.00 → 3.50") is the text of a button, which
 * cannot hold a `MoneyText` (its hidden form is a button too). Under Hide amounts each amount in
 * the words becomes "•••", so neither the value nor its sign reaches the DOM, the button's
 * `aria-label` included. `currency` is the line's own, which also stands for a decimal number
 * written without one (`amountPieces`). Returns the words as they are when amounts are shown.
 */
export function useOfferText(currency: () => string | null): (words: string) => string {
  const layout = useLayoutStore()
  const accounts = useAccountsStore()
  return (words) => {
    if (!layout.hideAmounts) return words
    const own = currency()
    const codes = new Set<string>(own ? [own] : [])
    for (const a of accounts.accounts) codes.add(a.balance.currency)
    return amountPieces(words, [...codes], own)
      .map((piece) => (typeof piece === 'string' ? piece : '•••'))
      .join('')
  }
}
