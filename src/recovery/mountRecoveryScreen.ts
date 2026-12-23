import { createApp } from 'vue'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import RecoveryScreen from './RecoveryScreen.vue'

/** What the recovery screen shows: see RecoveryScreen.vue. */
export type RecoveryScreenProps =
  | { mode: 'failed'; error: string }
  | { mode: 'repair' }
  | { mode: 'load-again'; step: 'swap' | 'sync' | 'empty' }

/**
 * Shows the recovery screen in `container`, in place of what it holds, as an app of its own with
 * PrimeVue (the app's theme preset, light): it needs none of the app's stores or its database.
 */
export function mountRecoveryScreen(container: HTMLElement, props: RecoveryScreenProps): void {
  const host = document.createElement('div')
  container.replaceChildren(host)
  const app = createApp(RecoveryScreen, props)
  app.use(PrimeVue, { theme: { preset: Aura, options: { darkModeSelector: '.dark' } } })
  app.mount(host)
}
