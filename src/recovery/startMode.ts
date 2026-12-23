import { loadLoadAgainStep, type LoadAgainStep } from '../sync/localState'

// How the app starts (MTKR-388, APP-13): the app itself, the Database repair screen (the address
// `?repair`, which a page's damaged-database error and Settings lead to), or a Load again from
// the remote that is under way. Kept small: `main.ts` reads it before anything else loads.

export type StartMode =
  | { kind: 'app' }
  | { kind: 'repair' }
  | { kind: 'load-again'; step: LoadAgainStep }

/** What to show at the start: a Load again under way wins over the address, the address over the app. */
export function startMode(search: string = location.search): StartMode {
  const step = loadLoadAgainStep()
  if (step !== null) return { kind: 'load-again', step }
  return new URLSearchParams(search).has('repair') ? { kind: 'repair' } : { kind: 'app' }
}

/** The app's own address, its first page. */
export function appAddress(): string {
  return import.meta.env.BASE_URL
}

/** The Database repair screen's address: the app opens it instead of itself, its database closed. */
export function repairAddress(): string {
  return `${import.meta.env.BASE_URL}?repair`
}

/** Leaves the app for the Database repair screen. */
export function openDatabaseRepair(): void {
  location.assign(repairAddress())
}

/** Starts the app again at its first page, in place of the page shown (a Load again's next step). */
export function restartApp(): void {
  location.replace(appAddress())
}

/** Loads the page shown again (the failed start's Reload). */
export function reloadPage(): void {
  location.reload()
}
