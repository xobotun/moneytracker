import { primeIcon, setIconClass } from '@/icons/sets'

/**
 * A balance correction's icon, wherever one shows: its row's badge in the Transactions list and
 * the Buttons that open the correction dialog. A check in a circle: "this balance is right".
 * Not "=" (Pavel, 2026-11-29: it looked too like the reorder handle's three bars), and not the
 * bullseye either (Pavel, 2026-12-10: on a phone "it's just three circles").
 */
export const CORRECTION_ICON = primeIcon('check-circle')

/** The same icon as a PrimeIcons class, for a Button's `icon`. */
export const CORRECTION_ICON_CLASS = setIconClass(CORRECTION_ICON)!
