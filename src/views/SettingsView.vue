<script setup lang="ts">
import { computed, defineAsyncComponent, reactive, ref, watch } from 'vue'
import Card from 'primevue/card'
import PageTitle from '@/components/PageTitle.vue'
import Select from 'primevue/select'
import ToggleSwitch from 'primevue/toggleswitch'
import Divider from 'primevue/divider'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import RadioButton from 'primevue/radiobutton'
import Button from 'primevue/button'
import Message from 'primevue/message'
import BaseCurrencySetting from '@/components/BaseCurrencySetting.vue'
import HomeZoneSetting from '@/components/HomeZoneSetting.vue'
import AppVersion from '@/components/AppVersion.vue'
import DatabaseExportSetting from '@/components/DatabaseExportSetting.vue'
import DatabaseRepair from '@/components/DatabaseRepair.vue'
import PageErrorMessage from '@/components/PageErrorMessage.vue'
import { isProviderComplete } from '@/sync/syncAfterConnect'
import ShareAppSetting from '@/components/ShareAppSetting.vue'
import BudgetSettingsSection from '@/components/budgets/BudgetSettingsSection.vue'
import { formatMoment } from '@/format/date'
import { timeAgo } from '@/format/ago'
import { useNow } from '@/composables/useNow'
import { zoneName } from '@/format/zoneName'
import { FALLBACK_ZONE, deviceZone } from '@/db/SyncedSettingKey'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import { useSettingsOptions } from './useSettingsOptions'
import { NAME_CLASH_NOTE, useSyncSettings } from './useSyncSettings'
import { readAgainAfterSync } from '@/syncRefresh'
import { applyProviderConfig, getDatabase, getSyncBackend } from '@/db/init'
import { GitHubTransport } from '@/sync/GitHubTransport'
import { githubReadmeUrl, githubTokenUrl, parseGitHubRepo } from '@/sync/githubTokenUrl'
import { SupabaseStorageTransport } from '@/sync/SupabaseStorageTransport'
import { S3Transport } from '@/sync/S3Transport'
import { githubBranch } from '@/sync/localState'
import type { SharedSetup } from '@/sync/shareApp'

// Dev builds only: a production bundle carries neither the component nor the generator.
const DemoDataSetting = import.meta.env.DEV
  ? defineAsyncComponent(() => import('@/components/DemoDataSetting.vue'))
  : null

const {
  layoutStore,
  themePresetOptions,
  selectedPreset,
  saveError,
  onDarkModeChange,
  hideAmountsError,
  onHideAmountsChange,
  boundStyleError,
  boundStyleOptions,
  selectedBoundStyle,
  balanceRowsError,
  balanceRowsOptions,
  selectedBalanceRows,
  amountKeyboardError,
  amountKeyboardOptions,
  amountKeyboardHint,
  selectedAmountKeyboard,
  groupNeighboursError,
  groupNeighboursOptions,
  groupNeighboursHint,
  selectedGroupNeighbours,
  navPositionOptions,
  selectedNavPosition,
  collapseModeOptions,
  selectedCollapseMode,
  showCollapseMode,
  timeFormatOptions,
  selectedTimeFormat,
  dateFormatOptions,
  selectedDateFormat,
  shortDateFormatOptions,
  selectedShortDateFormat,
} = useSettingsOptions()

// `getSyncBackend` is passed as a getter (not called) so the composable reads
// the live registry each time: saving the provider config rebuilds the
// backend, and "Sync now" / availability follow it without a reload.
// After a sync, and after one whose upload failed once its merge was in the
// database (`afterSync`), the stores are read again and the open Transactions
// list re-reads (`readAgainAfterSync`, TXLIST-17.4): the merge may have brought
// transactions, accounts, tags, currency formats and rates, and the budget
// counts it settled are checked against them.
const sync = useSyncSettings({
  db: getDatabase(),
  backend: getSyncBackend,
  onProviderConfigSaved: applyProviderConfig,
  afterSync: readAgainAfterSync,
})
const backendAvailable = sync.backendAvailable

// Every sync that ends, also one whose upload failed after it seeded a home zone (TZ-16.5), reads
// the home zone again: the seed is in this device's database whether or not it reached the remote.
const timeSettings = useTimeSettingsStore()
watch(sync.syncing, (now, before) => {
  if (before && !now) {
    timeSettings
      .hydrate()
      .catch((e: unknown) => console.warn('Could not read the home time zone again.', e))
  }
})

// The provider field saved last: when the browser refuses the save, the
// message shows right under that field (SYNC-01.11), in view on a phone too.
const lastProviderField = ref<string | null>(null)
function saveProvider(field: string): void {
  lastProviderField.value = field
  // A confirmed scan connects at once; typed fields wait for the next blur (SYNC-14.4, SYNC-14.5).
  sync.saveProviderConfig({ atOnce: field === 'scan' })
}
/** A setup scanned from another phone is saved as if typed here: GitHub chosen, then the one save, whose sync starts at once (SYNC-14.3, SYNC-14.5). */
function applyScannedSetup(setup: SharedSetup): void {
  const config = sync.providerConfig.value
  config.github.repo = setup.repo
  config.github.branch = setup.branch
  config.github.token = setup.token
  config.active = 'github'
  saveProvider('scan')
}
function refusedAt(field: string): boolean {
  return sync.providerConfigError.value !== null && lastProviderField.value === field
}

const SYNC_DECISION_LABELS: Record<string, string> = {
  'first-sync-upload': 'first upload to the remote',
  none: 'already in sync, nothing to do',
  'upload-local': 'uploaded local changes',
  merge: 'merged remote changes and uploaded',
}

/**
 * The zone a sync found in sync yet uploaded set as the home zone: this device's when that sync
 * ended (what `seedHomeZone` wrote), kept for its line, so a zone picked later does not rename it.
 */
const seededZone = ref<string | null>(null)
watch(sync.lastSyncOutcome, (outcome) => {
  seededZone.value =
    outcome?.decision === 'none' && outcome.uploaded ? (deviceZone() ?? FALLBACK_ZONE) : null
})

/**
 * What the last sync did, after "Synced at {time}:". In sync yet uploaded: neither side held a
 * home time zone, so this device's was set and sent (TZ-16.5).
 */
function syncedLabel(outcome: { decision: string; uploaded: boolean }): string {
  if (outcome.decision === 'none' && outcome.uploaded) {
    const zone = seededZone.value ?? deviceZone() ?? FALLBACK_ZONE
    return `set the home time zone to this device's (${zoneName(zone)}) and uploaded it`
  }
  return SYNC_DECISION_LABELS[outcome.decision] ?? outcome.decision
}

// Show a short hash (first 8 chars) inline, full value as a tooltip via `title`.
function shortHash(hash: string | null | undefined): string {
  if (!hash) return '—'
  return hash.length > 8 ? hash.slice(0, 8) + '…' : hash
}

function formatInstant(iso: string | null | undefined): string {
  if (!iso) return '—'
  // Display by the time and date preferences; the raw ISO string lives in the tooltip.
  return formatMoment(new Date(iso))
}

// "Last synced 5 minutes ago" (SYNC-13.11): this device's last successful sync, any tab's, kept
// current while the page is open.
const now = useNow()
const lastSyncedAgo = computed(() => {
  const at = sync.lastSyncedAt.value
  return at === null ? null : timeAgo(new Date(at), now.value)
})

const localHashMatchesLastSync = computed(() => {
  const local = sync.localHash.value
  const last = sync.lastKnownRemoteState.value?.hash
  return local !== null && last !== undefined && local === last
})

// Validate is an auth-only ping — it builds a transport directly from the
// in-form provider config, not from getSyncBackend(). getSyncBackend()
// returns the CONFIGURED (active) backend, which may be a different
// provider than the one the user is currently editing/validating.
type ValidateStatus = 'idle' | 'ok' | 'fail'
const validating = reactive<{ supabase: boolean; s3: boolean; github: boolean }>({
  supabase: false,
  s3: false,
  github: false,
})
const validateStatus = reactive<{
  supabase: ValidateStatus
  s3: ValidateStatus
  github: ValidateStatus
}>({
  supabase: 'idle',
  s3: 'idle',
  github: 'idle',
})
const validateMessage = reactive<{ supabase: string; s3: string; github: string }>({
  supabase: '',
  s3: '',
  github: '',
})

const canValidateGitHub = computed(
  () => !!sync.providerConfig.value.github.repo && !!sync.providerConfig.value.github.token,
)
const gitHubTokenUrl = computed(() =>
  githubTokenUrl(sync.providerConfig.value.github.repo, sync.deviceName.value),
)
// While the Branch field holds a name that is refused, the stored branch is the one in use
// (SYNC-01.18), so the link follows that.
const gitHubReadmeUrl = computed(() =>
  githubReadmeUrl(
    sync.providerConfig.value.github.repo,
    sync.githubBranchError.value
      ? sync.githubBranchInUse.value
      : sync.providerConfig.value.github.branch,
  ),
)
// The faint line and "Create a README" show only while the last sync found the repository empty,
// for the repository and branch the fields hold now (SYNC-01.19, MTKR-320).
const showReadmeHelp = computed(() => {
  const err = sync.lastSyncError.value
  if (err?.kind !== 'github-empty-repository') return false
  const github = sync.providerConfig.value.github
  const branch = sync.githubBranchError.value
    ? sync.githubBranchInUse.value
    : githubBranch(github.branch)
  return err.repo === github.repo.trim() && err.branch === branch
})
const gitHubRepoToPick = computed(
  () => parseGitHubRepo(sync.providerConfig.value.github.repo)?.repo ?? null,
)
const gitHubRepoName = computed(
  () => sync.providerConfig.value.github.repo.trim(),
)
const canValidateSupabase = computed(
  () => !!sync.providerConfig.value.supabase.url && !!sync.providerConfig.value.supabase.anonKey,
)
const canValidateS3 = computed(
  () =>
    !!sync.providerConfig.value.s3.endpoint &&
    !!sync.providerConfig.value.s3.accessKeyId &&
    !!sync.providerConfig.value.s3.secretKey,
)

// Set by a Validate that worked: imports put raw bank lines into this repository.
const githubPublic = ref(false)

async function onValidateGitHub(): Promise<void> {
  validating.github = true
  try {
    const t = new GitHubTransport(sync.providerConfig.value.github)
    const { private: isPrivate } = await t.validate()
    githubPublic.value = !isPrivate
    validateStatus.github = 'ok'
    validateMessage.github = ''
  } catch (e) {
    githubPublic.value = false
    validateStatus.github = 'fail'
    validateMessage.github = (e as Error).message
  } finally {
    validating.github = false
  }
}

async function onValidateSupabase(): Promise<void> {
  validating.supabase = true
  try {
    const t = new SupabaseStorageTransport(
      sync.providerConfig.value.supabase,
      'db.sqlite',
      'db.sqlite.json',
    )
    await t.validate()
    validateStatus.supabase = 'ok'
    validateMessage.supabase = ''
  } catch (e) {
    validateStatus.supabase = 'fail'
    validateMessage.supabase = (e as Error).message
  } finally {
    validating.supabase = false
  }
}

async function onValidateS3(): Promise<void> {
  validating.s3 = true
  try {
    const cfg = sync.providerConfig.value.s3
    const t = new S3Transport(cfg, cfg.objectKey, `${cfg.objectKey}.json`)
    await t.validate()
    validateStatus.s3 = 'ok'
    validateMessage.s3 = ''
  } catch (e) {
    validateStatus.s3 = 'fail'
    validateMessage.s3 = (e as Error).message
  } finally {
    validating.s3 = false
  }
}
</script>

<template>
  <Card>
    <template #title><PageTitle>Settings</PageTitle></template>
    <template #content>
      <Divider align="left" type="solid">
        <b>Visual</b>
      </Divider>
      <div class="flex flex-col gap-4">
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <label id="theme-preset-label" for="theme-preset">Theme preset</label>
          <Select
            id="theme-preset"
            aria-labelledby="theme-preset-label"
            v-model="selectedPreset"
            :options="themePresetOptions"
            optionLabel="name"
          />
        </div>
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <label for="dark-mode">Dark mode</label>
          <ToggleSwitch
            id="dark-mode"
            :model-value="layoutStore.isDark"
            @update:model-value="onDarkModeChange"
          />
        </div>
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <label id="nav-position-label" for="nav-position">Nav position</label>
          <Select
            id="nav-position"
            aria-labelledby="nav-position-label"
            v-model="selectedNavPosition"
            :options="navPositionOptions"
            optionLabel="name"
          />
        </div>
        <div
          v-if="showCollapseMode"
          class="flex flex-col md:flex-row md:items-center md:justify-between gap-1"
        >
          <label id="collapse-mode-label" for="collapse-mode">Sidebar mode</label>
          <Select
            id="collapse-mode"
            aria-labelledby="collapse-mode-label"
            v-model="selectedCollapseMode"
            :options="collapseModeOptions"
            optionLabel="name"
          />
        </div>
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <label id="time-format-label" for="time-format">Time format</label>
          <Select
            id="time-format"
            aria-labelledby="time-format-label"
            v-model="selectedTimeFormat"
            :options="timeFormatOptions"
            optionLabel="name"
          />
        </div>
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <label id="date-format-label" for="date-format">Date format</label>
          <Select
            id="date-format"
            aria-labelledby="date-format-label"
            v-model="selectedDateFormat"
            :options="dateFormatOptions"
            optionLabel="name"
          />
        </div>
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <label id="short-date-format-label" for="short-date-format">Dates without a year</label>
          <Select
            id="short-date-format"
            aria-labelledby="short-date-format-label"
            v-model="selectedShortDateFormat"
            :options="shortDateFormatOptions"
            optionLabel="name"
          />
        </div>
        <div class="flex flex-col gap-1">
          <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
            <label id="group-neighbours-label" for="group-neighbours">Group neighbouring transactions</label>
            <Select
              id="group-neighbours"
              aria-labelledby="group-neighbours-label"
              v-model="selectedGroupNeighbours"
              :options="groupNeighboursOptions"
              optionLabel="name"
              aria-describedby="group-neighbours-hint"
            />
          </div>
          <small id="group-neighbours-hint" class="text-gray-500 md:text-right dark:text-gray-400">
            {{ groupNeighboursHint }}
          </small>
          <Message v-if="groupNeighboursError" severity="error" :closable="false" class="text-sm">
            {{ groupNeighboursError }}
          </Message>
        </div>
        <Message v-if="saveError" severity="error" :closable="false" class="text-sm">
          {{ saveError }}
        </Message>
      </div>

      <Divider align="left" type="solid">
        <b>Money</b>
      </Divider>
      <div class="flex flex-col gap-4">
        <BaseCurrencySetting />
        <HomeZoneSetting />
        <div class="flex flex-col gap-1">
          <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
            <label for="hide-amounts">Hide amounts</label>
            <ToggleSwitch
              input-id="hide-amounts"
              :model-value="layoutStore.hideAmounts"
              :pt="{ input: { 'aria-describedby': 'hide-amounts-hint' } }"
              @update:model-value="onHideAmountsChange"
            />
          </div>
          <small id="hide-amounts-hint" class="text-gray-500 md:text-right dark:text-gray-400">
            For using the app where others can see the screen; tap an amount to show it.
          </small>
          <Message v-if="hideAmountsError" severity="error" :closable="false" class="text-sm">
            {{ hideAmountsError }}
          </Message>
        </div>
        <div class="flex flex-col gap-1">
          <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
            <label id="bound-style-label" for="bound-style">Partly-known totals</label>
            <Select
              id="bound-style"
              aria-labelledby="bound-style-label"
              v-model="selectedBoundStyle"
              :options="boundStyleOptions"
              optionLabel="name"
              aria-describedby="bound-style-hint"
            />
          </div>
          <small id="bound-style-hint" class="text-gray-500 md:text-right dark:text-gray-400">
            Where ≥ or ≤ goes when some amounts of a total have no exchange rate; ≈ follows it.
          </small>
          <Message v-if="boundStyleError" severity="error" :closable="false" class="text-sm">
            {{ boundStyleError }}
          </Message>
        </div>
        <div class="flex flex-col gap-1">
          <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
            <label id="balance-rows-label" for="balance-rows">Balances</label>
            <Select
              id="balance-rows"
              aria-labelledby="balance-rows-label"
              v-model="selectedBalanceRows"
              :options="balanceRowsOptions"
              optionLabel="name"
              aria-describedby="balance-rows-hint"
            />
          </div>
          <small id="balance-rows-hint" class="text-gray-500 md:text-right dark:text-gray-400">
            For the Accounts page and "balance now". Rows after today are the planned ones; counting
            them gives a peek at where a balance is heading.
          </small>
          <Message v-if="balanceRowsError" severity="error" :closable="false" class="text-sm">
            {{ balanceRowsError }}
          </Message>
        </div>
        <div class="flex flex-col gap-1">
          <div class="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
            <label id="amount-keyboard-label" for="amount-keyboard">Amount keyboard</label>
            <Select
              id="amount-keyboard"
              aria-labelledby="amount-keyboard-label"
              v-model="selectedAmountKeyboard"
              :options="amountKeyboardOptions"
              optionLabel="name"
              aria-describedby="amount-keyboard-hint"
            />
          </div>
          <small id="amount-keyboard-hint" class="text-gray-500 md:text-right dark:text-gray-400">
            {{ amountKeyboardHint }}
          </small>
          <Message v-if="amountKeyboardError" severity="error" :closable="false" class="text-sm">
            {{ amountKeyboardError }}
          </Message>
        </div>
      </div>

      <Divider align="left" type="solid">
        <b>Budgets</b>
      </Divider>
      <BudgetSettingsSection />

      <Divider align="left" type="solid">
        <b>This device</b>
      </Divider>
      <div class="flex flex-col gap-4">
        <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
          <label for="device-name">Device name</label>
          <InputText
            id="device-name"
            v-model="sync.deviceName.value"
            class="md:w-80"
            @blur="sync.saveDeviceName()"
          />
        </div>
        <p v-if="sync.deviceNameError.value" class="text-sm text-red-600" role="alert">
          {{ sync.deviceNameError.value }}
        </p>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          Used to identify this device when syncing. Each device needs a name of its own. Renaming
          it triggers one harmless re-merge on the next sync.
        </p>
      </div>
      <DatabaseExportSetting class="mt-4" />

      <Divider id="database-repair" align="left" type="solid">
        <b>Database repair</b>
      </Divider>
      <DatabaseRepair
        :provider-complete="isProviderComplete(sync.storedProviderConfig.value)"
        :ever-synced="sync.lastKnownRemoteState.value !== null"
      />

      <Divider align="left" type="solid">
        <b>Sync status</b>
      </Divider>
      <div class="flex flex-col gap-6">
        <!-- When this device last synced, and when it syncs on its own (SYNC-13.11) -->
        <div class="flex flex-col gap-1">
          <p v-if="lastSyncedAgo !== null" class="text-sm" data-testid="last-synced">
            Last synced
            <span :title="formatInstant(sync.lastSyncedAt.value)">{{ lastSyncedAgo }}</span>.
          </p>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            The app syncs on its own when it opens, when you come back to it and a minute after
            each change, except offline or on a metered connection.
          </p>
        </div>

        <!-- Last sync (this device) -->
        <div class="flex flex-col gap-1">
          <div class="font-medium">Last sync (this device)</div>
          <template v-if="sync.lastKnownRemoteState.value">
            <div class="flex justify-between text-sm">
              <span>When</span>
              <span :title="sync.lastKnownRemoteState.value.uploadedAtUtc">
                {{ formatInstant(sync.lastKnownRemoteState.value.uploadedAtUtc) }}
              </span>
            </div>
            <div class="flex justify-between text-sm">
              <span>Uploaded by</span>
              <span>{{ sync.lastKnownRemoteState.value.device }}</span>
            </div>
            <div class="flex justify-between text-sm">
              <span>Hash</span>
              <span :title="sync.lastKnownRemoteState.value.hash" class="font-mono">
                {{ shortHash(sync.lastKnownRemoteState.value.hash) }}
              </span>
            </div>
          </template>
          <div v-else class="text-sm text-gray-500 dark:text-gray-400">Never synced from this device.</div>
        </div>

        <!-- Current local database -->
        <div class="flex flex-col gap-1">
          <div class="flex justify-between items-center">
            <div class="font-medium">Current local database</div>
            <Button
              label="Recompute"
              severity="secondary"
              size="small"
              text
              @click="sync.recomputeLocalHash()"
            />
          </div>
          <template v-if="sync.localHash.value !== null">
            <div class="flex justify-between text-sm">
              <span>Hash</span>
              <span :title="sync.localHash.value" class="font-mono">
                {{ shortHash(sync.localHash.value) }}
                <span v-if="localHashMatchesLastSync" class="text-gray-500 dark:text-gray-400">
                  (matches last sync)
                </span>
              </span>
            </div>
            <div class="flex justify-between text-sm">
              <span>Computed at</span>
              <span>{{ formatInstant(sync.localHashComputedAt.value?.toISOString()) }}</span>
            </div>
          </template>
          <div v-else class="text-sm text-gray-500 dark:text-gray-400">
            Not computed yet. Configure a sync provider below, then click Recompute.
          </div>
        </div>

        <!-- Last seen remote -->
        <div class="flex flex-col gap-1">
          <div class="font-medium">Last seen remote</div>
          <template v-if="sync.lastFetchedRemoteSnapshot.value">
            <div class="flex justify-between text-sm">
              <span>When</span>
              <span :title="sync.lastFetchedRemoteSnapshot.value.uploadedAtUtc">
                {{ formatInstant(sync.lastFetchedRemoteSnapshot.value.uploadedAtUtc) }}
              </span>
            </div>
            <div class="flex justify-between text-sm">
              <span>Uploaded by</span>
              <span>{{ sync.lastFetchedRemoteSnapshot.value.device }}</span>
            </div>
            <div class="flex justify-between text-sm">
              <span>Hash</span>
              <span :title="sync.lastFetchedRemoteSnapshot.value.hash" class="font-mono">
                {{ shortHash(sync.lastFetchedRemoteSnapshot.value.hash) }}
              </span>
            </div>
          </template>
          <div v-else class="text-sm text-gray-500 dark:text-gray-400">No remote connection.</div>
        </div>

        <div class="flex flex-col gap-2 mt-2">
          <div class="flex items-center justify-between gap-2">
            <Button
              label="Sync now"
              icon="pi pi-sync"
              :loading="sync.syncing.value"
              :disabled="sync.syncing.value || !backendAvailable"
              @click="sync.syncNow()"
            />
            <span v-if="!backendAvailable" class="text-sm text-gray-500 dark:text-gray-400">
              No sync provider configured.
            </span>
          </div>
          <Message v-if="sync.syncNotice.value" severity="warn" :closable="false" class="text-sm">
            {{ sync.syncNotice.value }}
          </Message>
          <PageErrorMessage
            v-if="sync.lastSyncError.value"
            class="text-sm"
            :text="`Sync failed at ${formatInstant(sync.lastSyncError.value.atUtc)}: ${sync.lastSyncError.value.message}`"
            :damaged="sync.lastSyncError.value.kind === 'database-damaged'"
          />
          <Message
            v-else-if="sync.lastSyncOutcome.value"
            severity="success"
            :closable="false"
            class="text-sm"
          >
            Synced at {{ formatInstant(sync.lastSyncOutcome.value.atUtc) }}:
            {{ syncedLabel(sync.lastSyncOutcome.value) }}.
            <template v-if="sync.lastSyncOutcome.value.conflicts > 0">
              {{ sync.lastSyncOutcome.value.conflicts }} conflicting
              {{ sync.lastSyncOutcome.value.conflicts === 1 ? 'row was' : 'rows were' }}
              resolved automatically by the sync rules.
            </template>
          </Message>
          <Message
            v-if="!sync.lastSyncError.value && sync.lastSyncOutcome.value?.nameClash"
            severity="warn"
            :closable="false"
            class="text-sm"
          >
            {{ NAME_CLASH_NOTE }}
          </Message>
        </div>
      </div>

      <Divider align="left" type="solid">
        <b>Sync provider</b>
      </Divider>
      <div class="flex flex-col gap-6">
        <!-- Active selector -->
        <div class="flex flex-wrap items-center gap-4">
          <span class="font-medium mr-2">Active:</span>
          <div class="flex items-center gap-2">
            <RadioButton
              v-model="sync.providerConfig.value.active"
              inputId="provider-none"
              value="none"
              @change="saveProvider('provider-active')"
            />
            <label for="provider-none">None</label>
          </div>
          <div class="flex items-center gap-2">
            <RadioButton
              v-model="sync.providerConfig.value.active"
              inputId="provider-supabase"
              value="supabase"
              @change="saveProvider('provider-active')"
            />
            <label for="provider-supabase">Supabase</label>
          </div>
          <div class="flex items-center gap-2">
            <RadioButton
              v-model="sync.providerConfig.value.active"
              inputId="provider-s3"
              value="s3"
              @change="saveProvider('provider-active')"
            />
            <label for="provider-s3">S3-compatible</label>
          </div>
          <div class="flex items-center gap-2">
            <RadioButton
              v-model="sync.providerConfig.value.active"
              inputId="provider-github"
              value="github"
              @change="saveProvider('provider-active')"
            />
            <label for="provider-github">GitHub</label>
          </div>
        </div>
        <p v-if="refusedAt('provider-active')" class="text-sm text-red-600" role="alert">
          {{ sync.providerConfigError.value }}
        </p>

        <!-- Supabase block -->
        <div class="flex flex-col gap-2">
          <div class="font-medium">Supabase</div>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="sb-url">URL</label>
            <InputText
              id="sb-url"
              v-model="sync.providerConfig.value.supabase.url"
              class="md:w-80"
              placeholder="https://xxx.supabase.co"
              @blur="saveProvider('sb-url')"
            />
          </div>
          <p v-if="refusedAt('sb-url')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="sb-key">Anon key</label>
            <Password
              inputId="sb-key"
              v-model="sync.providerConfig.value.supabase.anonKey"
              :feedback="false"
              toggleMask
              inputClass="md:w-80"
              @blur="saveProvider('sb-key')"
            />
          </div>
          <p v-if="refusedAt('sb-key')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="sb-bucket">Storage bucket</label>
            <InputText
              id="sb-bucket"
              v-model="sync.providerConfig.value.supabase.bucket"
              class="md:w-80"
              @blur="saveProvider('sb-bucket')"
            />
          </div>
          <p v-if="refusedAt('sb-bucket')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Keep this bucket private. It holds all your data in one database file, and imports add
            the bank's lines as they came: names, IBANs, card and ID numbers.
          </p>
          <div class="flex items-end gap-2">
            <Button
              label="Validate"
              :loading="validating.supabase"
              :disabled="!canValidateSupabase"
              @click="onValidateSupabase"
            />
            <span v-if="validateStatus.supabase === 'ok'" class="text-sm text-green-600">
              Connected.
            </span>
            <span v-if="validateStatus.supabase === 'fail'" class="text-sm text-red-600">
              {{ validateMessage.supabase }}
            </span>
          </div>
        </div>

        <!-- S3-compatible block -->
        <div class="flex flex-col gap-2">
          <div class="font-medium">S3-compatible (Backblaze B2 / Cloudflare R2)</div>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="s3-endpoint">Endpoint</label>
            <InputText
              id="s3-endpoint"
              v-model="sync.providerConfig.value.s3.endpoint"
              class="md:w-80"
              placeholder="https://…"
              @blur="saveProvider('s3-endpoint')"
            />
          </div>
          <p v-if="refusedAt('s3-endpoint')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="s3-region">Region</label>
            <InputText
              id="s3-region"
              v-model="sync.providerConfig.value.s3.region"
              class="md:w-80"
              @blur="saveProvider('s3-region')"
            />
          </div>
          <p v-if="refusedAt('s3-region')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="s3-akid">Access key ID</label>
            <InputText
              id="s3-akid"
              v-model="sync.providerConfig.value.s3.accessKeyId"
              class="md:w-80"
              @blur="saveProvider('s3-akid')"
            />
          </div>
          <p v-if="refusedAt('s3-akid')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="s3-sk">Secret key</label>
            <Password
              inputId="s3-sk"
              v-model="sync.providerConfig.value.s3.secretKey"
              :feedback="false"
              toggleMask
              inputClass="md:w-80"
              @blur="saveProvider('s3-sk')"
            />
          </div>
          <p v-if="refusedAt('s3-sk')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="s3-bucket">Bucket</label>
            <InputText
              id="s3-bucket"
              v-model="sync.providerConfig.value.s3.bucket"
              class="md:w-80"
              @blur="saveProvider('s3-bucket')"
            />
          </div>
          <p v-if="refusedAt('s3-bucket')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Keep this bucket private. It holds all your data in one database file, and imports add
            the bank's lines as they came: names, IBANs, card and ID numbers.
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="s3-key">Object key</label>
            <InputText
              id="s3-key"
              v-model="sync.providerConfig.value.s3.objectKey"
              class="md:w-80"
              @blur="saveProvider('s3-key')"
            />
          </div>
          <p v-if="refusedAt('s3-key')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex items-end gap-2">
            <Button
              label="Validate"
              :loading="validating.s3"
              :disabled="!canValidateS3"
              @click="onValidateS3"
            />
            <span v-if="validateStatus.s3 === 'ok'" class="text-sm text-green-600">
              Connected.
            </span>
            <span v-if="validateStatus.s3 === 'fail'" class="text-sm text-red-600">
              {{ validateMessage.s3 }}
            </span>
          </div>
        </div>

        <!-- GitHub block -->
        <div class="flex flex-col gap-2">
          <div class="font-medium">GitHub</div>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="gh-repo">Repository</label>
            <InputText
              id="gh-repo"
              v-model="sync.providerConfig.value.github.repo"
              class="md:w-80"
              placeholder="owner/repo"
              @blur="saveProvider('gh-repo')"
            />
          </div>
          <p v-if="refusedAt('gh-repo')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <p class="text-sm text-gray-500 dark:text-gray-400">
            Keep this repository private. It holds all your data as plain CSV files, and imports add
            the bank's lines as they came: names, IBANs, card and ID numbers.
          </p>
          <!-- A sync cannot write into a repository with no commit (MTKR-284). The disabled
               button's label leaves out "repository": Playwright's getByLabel('Repository')
               matches any aria-label holding the word. -->
          <div
            v-if="showReadmeHelp"
            class="flex flex-col md:flex-row md:items-center md:justify-between gap-1"
          >
            <p class="text-sm text-gray-500 dark:text-gray-400">
              The repository needs at least one commit: create it on GitHub with "Add a README file"
              ticked.
            </p>
            <div class="flex flex-wrap items-center gap-2">
              <span
                v-if="!gitHubReadmeUrl"
                id="gh-readme-reason"
                class="text-sm text-gray-500 dark:text-gray-400"
              >
                Enter the repository first
              </span>
              <Button
                v-if="gitHubReadmeUrl"
                as="a"
                :href="gitHubReadmeUrl"
                target="_blank"
                rel="noopener noreferrer"
                label="Create a README"
                icon="pi pi-external-link"
                severity="secondary"
                :pt="{ label: { class: 'hidden md:inline' } }"
                :aria-label="`Create a README in ${gitHubRepoName} on GitHub (opens GitHub)`"
              />
              <Button
                v-else
                label="Create a README"
                icon="pi pi-external-link"
                severity="secondary"
                disabled
                :pt="{ label: { class: 'hidden md:inline' } }"
                aria-label="Create a README on GitHub"
                aria-describedby="gh-readme-reason"
              />
            </div>
          </div>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="gh-branch">Branch</label>
            <InputText
              id="gh-branch"
              v-model="sync.providerConfig.value.github.branch"
              class="md:w-80"
              @blur="saveProvider('gh-branch')"
            />
          </div>
          <p v-if="sync.githubBranchError.value" class="text-sm text-red-600" role="alert">
            {{ sync.githubBranchError.value }}
          </p>
          <p v-else-if="refusedAt('gh-branch')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1">
            <label for="gh-token">Token (PAT)</label>
            <div class="flex flex-wrap items-center gap-2">
              <span
                v-if="!gitHubTokenUrl"
                id="gh-token-reason"
                class="text-sm text-gray-500 dark:text-gray-400"
              >
                Enter the repository first
              </span>
              <Button
                v-if="gitHubTokenUrl"
                as="a"
                :href="gitHubTokenUrl"
                target="_blank"
                rel="noopener noreferrer"
                label="Create a token"
                icon="pi pi-external-link"
                severity="secondary"
                :pt="{ label: { class: 'hidden md:inline' } }"
                :aria-label="`Create a GitHub token for ${gitHubRepoName} (opens GitHub)`"
              />
              <Button
                v-else
                label="Create a token"
                icon="pi pi-external-link"
                severity="secondary"
                disabled
                :pt="{ label: { class: 'hidden md:inline' } }"
                aria-label="Create a GitHub token (enter the repository first)"
                aria-describedby="gh-token-reason"
              />
              <Password
                inputId="gh-token"
                v-model="sync.providerConfig.value.github.token"
                :feedback="false"
                toggleMask
                inputClass="md:w-80"
                @blur="saveProvider('gh-token')"
              />
            </div>
          </div>
          <p v-if="gitHubRepoToPick" class="text-sm text-gray-500 dark:text-gray-400">
            On GitHub, under Repository access, choose Only select repositories and pick
            {{ gitHubRepoToPick }}.
          </p>
          <p v-if="refusedAt('gh-token')" class="text-sm text-red-600" role="alert">
            {{ sync.providerConfigError.value }}
          </p>
          <div class="flex items-end gap-2">
            <Button
              label="Validate"
              :loading="validating.github"
              :disabled="!canValidateGitHub"
              @click="onValidateGitHub"
            />
            <span v-if="validateStatus.github === 'ok'" class="text-sm text-green-600">
              Connected.
            </span>
            <span
              v-if="validateStatus.github === 'ok' && githubPublic"
              class="text-sm text-red-600"
            >
              This repository is public: anyone can read your data, the imported bank lines
              included. Make it private on GitHub.
            </span>
            <span v-if="validateStatus.github === 'fail'" class="text-sm text-red-600">
              {{ validateMessage.github }}
            </span>
          </div>
        </div>
      </div>

      <Divider align="left" type="solid">
        <b>Share app</b>
      </Divider>
      <ShareAppSetting
        :active="sync.providerConfig.value.active"
        :github="sync.providerConfig.value.github"
        :stored="sync.storedProviderConfig.value"
        :save-error="refusedAt('scan') ? sync.providerConfigError.value : null"
        @scanned="applyScannedSetup"
      />

      <template v-if="DemoDataSetting">
        <Divider align="left" type="solid">
          <b>Developer</b>
        </Divider>
        <DemoDataSetting />
      </template>

      <AppVersion class="mt-6" />
    </template>
  </Card>
</template>
