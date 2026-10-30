import { inject, ref, type InjectionKey, type Ref } from 'vue'

/**
 * What the app's layout tells a page about the top bar: on a narrow screen
 * with the navigation at the top, the bar shows the page's title and takes
 * the page's actions (see AppMenubar and PageTitle).
 */
export interface PageBar {
  /** The page's title and actions go in the app's top bar: a narrow screen with the nav bar at the top. */
  inBar: Readonly<Ref<boolean>>
  /** The page asks the bar to hide its title (the search field is open in its place, Task 1B). */
  titleHidden: Ref<boolean>
}

export const PAGE_BAR: InjectionKey<PageBar> = Symbol('pageBar')

/** The element in the top bar that a page teleports its actions to. */
export const PAGE_ACTIONS_ID = 'page-actions'

/**
 * The layout's `PageBar`; outside the layout (a test, a page mounted alone)
 * a fresh one of the same shape: the title stays in the page.
 */
export function usePageBar(): PageBar {
  return inject(PAGE_BAR, () => ({ inBar: ref(false), titleHidden: ref(false) }), true)
}
