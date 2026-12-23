import './assets/main.css'
import 'primeicons/primeicons.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { usePreset } from '@primeuix/themes'
import Aura from '@primevue/themes/aura'

import App from './App.vue'
import router from './router'
import { pickerLocale } from './format/date'
import { initDatabase } from './db/init'
import { useLayoutStore } from './stores/layout'
import { useMoneySettingsStore } from './stores/moneySettings'
import { useTimeSettingsStore } from './stores/timeSettings'
import { useCurrencyFormatsStore } from './stores/currencyFormats'
import { useRatesStore } from './stores/rates'
import { themePresets } from './stores/layout-types'
import { showStartupError } from './startupScreen'
import { startMode } from './recovery/startMode'
import type { RecoveryScreenProps } from './recovery/mountRecoveryScreen'
import { afterFirstPage, startAppWide } from './startupWork'
import { syncAtAppOpen } from './autoSync'

/** The app once mounted: a start that fails after it unmounts it before the recovery screen shows. */
let mountedApp: ReturnType<typeof createApp> | null = null

async function bootstrap(): Promise<void> {
  await initDatabase()

  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)
  app.use(router)
  app.use(PrimeVue, {
    locale: pickerLocale(),
    theme: {
      preset: Aura,
      options: {
        darkModeSelector: '.dark',
      },
    },
  })

  const layoutStore = useLayoutStore()
  await Promise.all([
    layoutStore.hydrate(),
    useMoneySettingsStore().hydrate(),
    // Without the stored zone, the device's own is used: the app still starts.
    useTimeSettingsStore()
      .hydrate()
      .catch((e) => console.warn('Could not load the home time zone.', e)),
    // Without the database's rows, amounts keep the seed's formats: the app still starts.
    useCurrencyFormatsStore()
      .load()
      .catch((e) => console.warn('Could not load the currency formats.', e)),
  ])

  // Apply persisted theme settings
  if (layoutStore.themePreset !== 'Aura') {
    usePreset(themePresets[layoutStore.themePreset])
  }
  document.documentElement.classList.toggle('dark', layoutStore.isDark)

  app.mount('#app')
  mountedApp = app
  startAppWide()

  // Fetch the newest exchange rates in the background when the stored ones are
  // older than yesterday and the device is online; the app works on whatever
  // it has meanwhile. The rates store also catches up when the browser comes
  // back online.
  useRatesStore()
    .refreshIfStale()
    .catch((e) => console.warn('Could not refresh the exchange rates.', e))

  // Read the budgets in the background when there are any, so each
  // transaction written from now on stores which budgets counted it
  // (budget_counts), though no Budgets page is open. Only once the page the
  // app opened on has shown its content (its reads go first on the database
  // lock, final review I3), a Budgets page's own load joined rather than
  // repeated; imported then: the store and its engine stay out of the first
  // bundle.
  afterFirstPage(router)
    .then(() => import('./stores/budgets'))
    .then(({ useBudgetsStore }) => useBudgetsStore().ensureLoaded())
    .catch((e) => console.warn('Could not load the budgets.', e))

  // Sync once the app has opened (SYNC-13.2), also once the page opened on has shown its content:
  // the sync hashes the database, and its reads queue on the database lock behind the page's.
  afterFirstPage(router)
    .then(syncAtAppOpen)
    .catch((e) => console.warn('Could not start the sync at the app open.', e))
}

/**
 * Shows the recovery screen (MTKR-388, APP-13.1) in place of the app: a failed start, Database
 * repair, or a Load again under way. Loaded only then. Should even that fail, the plain startup
 * error stands in.
 */
function showRecovery(props: RecoveryScreenProps): void {
  const el = document.getElementById('app')
  if (!el) return
  import('./recovery/mountRecoveryScreen')
    .then(({ mountRecoveryScreen }) => mountRecoveryScreen(el, props))
    .catch((e) => {
      console.error('Could not show the recovery screen:', e)
      showStartupError(el, props.mode === 'failed' ? props.error : e)
    })
}

const mode = startMode()
if (mode.kind === 'app') {
  bootstrap().catch((err) => {
    console.error('Failed to initialize app:', err)
    try {
      mountedApp?.unmount()
    } catch (e) {
      console.warn('Could not unmount the app.', e)
    }
    showRecovery({ mode: 'failed', error: err instanceof Error ? err.message : String(err) })
  })
} else if (mode.kind === 'repair') {
  showRecovery({ mode: 'repair' })
} else {
  showRecovery({ mode: 'load-again', step: mode.step })
}
