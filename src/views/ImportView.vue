<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Card from 'primevue/card'
import Message from 'primevue/message'
import FormRefusal from '@/components/FormRefusal.vue'
import PageTitle from '@/components/PageTitle.vue'
import UndoToast from '@/components/transactions/UndoToast.vue'
import ImportActionBar from '@/components/import/ImportActionBar.vue'
import ImportDeviceFiles from '@/components/import/ImportDeviceFiles.vue'
import ImportDropZone from '@/components/import/ImportDropZone.vue'
import ImportedSoFar from '@/components/import/ImportedSoFar.vue'
import ImportFileList from '@/components/import/ImportFileList.vue'
import ImportPrompts from '@/components/import/ImportPrompts.vue'
import ImportResult from '@/components/import/ImportResult.vue'
import ImportResume from '@/components/import/ImportResume.vue'
import ImportRulesList from '@/components/import/ImportRulesList.vue'
import MoneyLoverAccounts from '@/components/import/MoneyLoverAccounts.vue'
import PartQuestions from '@/components/import/PartQuestions.vue'
import ReviewHeader from '@/components/import/ReviewHeader.vue'
import ReviewList from '@/components/import/ReviewList.vue'
import { dialogLineOf } from '@/components/import/dialogLine'
import { fileLabels, filePeriods } from '@/components/import/fileLabels'
import { foldedRefsOf, holdsOf, ignoredRefsOf, resumeOf } from '@/components/import/resume'
import TransactionDialog from '@/components/transactions/dialog/TransactionDialog.vue'
import { useToday } from '@/composables/useToday'
import type { KeptEdit } from '@/import/types'
import { notesOf } from '@/import/alreadyNote'
import { readSharedInbox, type SharedInbox } from '@/pwa/shareInbox'
import {
  NOT_KEPT_REGROUPED,
  useImportStore,
  type KeepAlso,
  type MadeOn,
} from '@/stores/importReview'
import type { DialogTarget } from './useTransactionDialog'

// The Import page (import design §5, §12; page plan Task P1): what shows follows the import
// store's phase. The start screen (nothing staged, or on entry while a review is in progress)
// offers the drop zone, what each account has imported so far and the rules; then the account
// question; then the review; then what the Import did. "Files on this device" (design §12.1) sits
// at the foot in every phase, open on the start screen. A line of the review or of the result
// opens in the transaction dialog (the dialog seam, filled by Task P6), and files another app
// shared arrive through the shared-files inbox (Task P14).

const store = useImportStore()
const route = useRoute()
const router = useRouter()
const { today } = useToday()

/** False until this entry's read settled; the page shows its phases from then on. */
const ready = ref(false)
/** This entry's read failed: the store's error shows, and nothing is offered. */
const readFailed = ref(false)
/**
 * The start screen while a review is in progress: shown on entry when a file is in review and no
 * result shows, left by Continue, a drop, files received from another app, or Review from the
 * result; "Import more files" returns to it.
 */
const showStart = ref(store.files.length > 0 && store.result === null)
/** `?shared=error`: the service worker could not keep the files another app shared. */
const notReceived = ref(false)
/** Why the files another app shared could not be staged; they stay in the inbox. */
const sharedError = ref<string | null>(null)
/**
 * The files of the last drop, or the last Add files, already in this review: the drop zone names
 * them under itself; where no zone shows (the review, the result), the page names them above.
 */
const alreadyDropped = ref<string[]>([])
/** Why the last drop or Add files failed. */
const actionError = ref<string | null>(null)

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Which part of the page shows. */
const section = computed<'start' | 'accounts' | 'review' | 'result'>(() => {
  if (store.phase === 'result') return 'result'
  if (store.phase === 'empty' || showStart.value) return 'start'
  return store.phase
})
/**
 * The unfinished import's banner counts the bank's staged lines and a MoneyLover export's, but not
 * the MoneyLover lines that wait quietly (folded: they wait for nothing yet, MLOVER-07.1).
 */
const resume = computed(() => {
  const lines = store.review?.lines ?? []
  return resumeOf(
    [...store.staged, ...store.moneyloverStaged],
    today.value,
    new Set([...ignoredRefsOf(lines), ...foldedRefsOf(lines)]),
  )
})
/** Whether a bank part still has no answer: its question shows (a MoneyLover account has its own). */
const bankAsks = computed(() => store.files.some((f) => f.parts.some((p) => p.answer === null)))
/**
 * Lines wait in the review, other than those recorded as ignored (they wait for nothing). Files with
 * no line waiting, such as one no reader recognised, have no banner: Files on this device, open on
 * the start screen, names each with its state and offers Remove.
 */
const holds = computed(() => holdsOf(store.review?.lines ?? []))
/** A file is in review on this device: lines wait, or a MoneyLover export's lines wait quietly (`holds`), so a reload leads back to the review. */
const inReview = computed(
  () => store.files.length > 0 && (resume.value.waiting > 0 || holds.value !== null),
)

/** "Received from another app: <names>", while the store holds what `receiveShared` staged. */
const receivedLine = computed(() => {
  const added = store.received?.added ?? []
  if (added.length === 0) return null
  const labels = fileLabels(store.files, filePeriods(store.staged))
  const shown = added.map((name) => {
    const file = store.files.find((f) => f.name === name)
    return (file && labels.get(file.id)?.short) ?? name
  })
  return `Received from another app: ${shown.join(', ')}`
})
/** Where a zone shows, the files of a drop already here are its to name. */
const zoneShown = computed(() => section.value === 'start' || section.value === 'accounts')
const alreadyHere = computed(() => [
  ...(store.received?.already ?? []),
  ...(zoneShown.value ? [] : alreadyDropped.value),
])

function clearNotes(): void {
  alreadyDropped.value = []
  actionError.value = null
  dismissedError.value = store.error
}

/**
 * The notes speak of the review as it was. Whatever moves it on takes them: a phase that changes
 * (the account question answered or cancelled, an Import, a Discard from any part of the page), a
 * result shown or dismissed, the last file removed. Synchronous: what the page's own drop changes
 * is seen while the drop runs, before the drop writes its own notes.
 */
watch(() => store.phase, clearNotes, { flush: 'sync' })
watch(() => store.result, clearNotes, { flush: 'sync' })
watch(
  () => store.files.length === 0,
  (empty) => {
    if (empty) clearNotes()
  },
  { flush: 'sync' },
)

// --- Entering: the store read again, the shared files staged ----------------------------------

/**
 * Stages the files another app shared (design §12.1), as a drop does, and empties the inbox only
 * once they are staged: a failure leaves them there for the next visit.
 */
async function receiveInbox(): Promise<void> {
  let inbox: SharedInbox
  try {
    inbox = await readSharedInbox()
  } catch (e) {
    console.warn('Could not read the files shared from another app.', e)
    return
  }
  if (inbox.files.length === 0) return
  try {
    await store.receiveShared(inbox.files)
  } catch (e) {
    sharedError.value = `Could not add the files shared from another app (${messageOf(e)}). They are kept for your next visit to this page.`
    return
  }
  showStart.value = false
  try {
    await inbox.clear()
  } catch (e) {
    // Staged already: the next visit finds them in this review and says so.
    console.warn('Could not empty the inbox of files shared from another app.', e)
  }
}

onMounted(async () => {
  notReceived.value = route.query.shared === 'error'
  // A return visit: the store holds a review, which shows at once while `load()` refreshes it
  // (STAGE-11.9); the first visit waits for the read.
  if (store.loaded) ready.value = true
  try {
    await store.load()
    readFailed.value = false
  } catch {
    // The store's error shows on the page.
    readFailed.value = true
  }
  if (!ready.value) {
    showStart.value = store.files.length > 0 && store.result === null
    ready.value = true
  }
  if (!readFailed.value) await receiveInbox()
  if ('shared' in route.query) {
    const rest = Object.fromEntries(Object.entries(route.query).filter(([key]) => key !== 'shared'))
    await router.replace({ query: rest })
  }
})

// --- Files: dropped, or chosen through Add files ------------------------------------------------

async function stage(files: File[]): Promise<void> {
  clearNotes()
  showStart.value = false
  if (files.length === 0) return
  try {
    const { already } = await store.addFiles(files)
    alreadyDropped.value = already
  } catch (e) {
    actionError.value = `Could not add the files (${messageOf(e)}).`
  }
}

/** Add files (the review header's, the file list's): the page's own picker, several files at once. */
const picker = useTemplateRef<HTMLInputElement>('picker')
function chooseFiles(): void {
  picker.value?.click()
}
async function picked(): Promise<void> {
  const input = picker.value
  if (input === null) return
  const files = [...(input.files ?? [])]
  // Choosing the same file again fires `change` again.
  input.value = ''
  await stage(files)
}

function continueReview(): void {
  clearNotes()
  showStart.value = false
}

// --- The result ---------------------------------------------------------------------------------

function reviewWaiting(): void {
  store.dismissResult()
  clearNotes()
  showStart.value = false
}

function importMore(): void {
  store.dismissResult()
  clearNotes()
  showStart.value = true
}

// --- The dialog seam (page plan Task P6) ----------------------------------------------------------

const dialogTarget = shallowRef<DialogTarget | null>(null)
/**
 * Why the store refused the last Keep for import or Save now: the dialog stays open, with what was
 * typed, and says it (P6 draws it with `FormRefusal`). Cleared by the next try and on closing.
 */
const dialogRefusal = ref<string | null>(null)

/** A line of the review or of the result, in the transaction dialog; nothing when it left the review. */
function openLine(ref: string): void {
  const line = dialogLineOf(ref, section.value === 'result' ? 'result' : 'review')
  dialogRefusal.value = null
  dialogTarget.value = line === null ? null : { mode: 'import', line }
}

function closeDialog(): void {
  dialogTarget.value = null
  dialogRefusal.value = null
}

/**
 * The grouping the open import dialog opened on (`ImportDialogLine.madeOn`): every Keep for import
 * and Save now pressed in it is made on it, so a refusal never moves it (the final review's m1).
 */
function openedOn(at: DialogTarget | null): MadeOn | undefined {
  return at?.mode === 'import' ? at.line.madeOn : undefined
}

/**
 * Keep for import: the dialog closes once the store kept the edit. The result is acted on only
 * while the dialog still shows the line it was pressed in: another line opened meanwhile keeps
 * its dialog and its own refusal. The store's refusal for a line regrouped since says why in its
 * own words ("Not kept: …"), shown as it is; a failed write is wrapped.
 */
async function kept(ref: string, edit: KeptEdit, also: KeepAlso): Promise<void> {
  const at = dialogTarget.value
  dialogRefusal.value = null
  try {
    await store.keep(ref, edit, also, openedOn(at), { later: true })
  } catch (e) {
    if (dialogTarget.value === at) {
      const reason = messageOf(e)
      dialogRefusal.value =
        reason === NOT_KEPT_REGROUPED ? reason : `Could not keep the edit (${reason}).`
    }
    return
  }
  if (dialogTarget.value === at) closeDialog()
}

// --- The Undo toast: one corner for the page ------------------------------------------------------

const UNDO_SECONDS = 10
/**
 * The Import the toast offers to undo: its stamp, its text and a key to count down afresh. Fed by
 * Save now (the dialog) and by Ignore selected (the action bar), shown in one corner of the page
 * above the bar, which outlives the review: an Ignore that takes the last lines still offers it.
 */
const imported = ref<{ stamp: string; text: string; key: number } | null>(null)
/** Why the toast's Undo was refused, said on the toast in place of its text while the toast shows. */
const undoError = ref<string | null>(null)
/** The action bar's height, so the corner sits above it and never over it. */
const barHeight = ref(0)
/**
 * What an Undo said (`store.undoError`) when no other place says it: no result shows, the page did
 * not fail to read, and no toast shows. An Undo from the toast refused (another tab changed a row
 * it wrote, which also takes the toast away), or one from the toast or the result screen that went
 * through but could not put its lines back, has no screen of its own left. A failed Import is
 * said by the action bar, a failed Save now by the dialog, never here as well; a refused Undo
 * while the toast still shows is said by the toast.
 */
const storeNote = computed(() =>
  store.result === null &&
  !readFailed.value &&
  !toastShown.value &&
  store.undoError !== null &&
  store.error !== dismissedError.value
    ? store.undoError
    : null,
)
/** The store's error as it stood when the notes were last cleared: the store keeps it, the page lets it go. */
const dismissedError = ref<string | null>(null)
watch(
  () => store.error,
  (e) => {
    if (e === null) dismissedError.value = null
  },
)
let toastKeys = 0
/** Offered while that Import is still the one the store can undo. */
const toastShown = computed(
  () => imported.value !== null && store.canUndo && imported.value.stamp === store.undoStamp,
)
// The toast's words go with it: a refused Undo that took the toast away is the page's to say.
watch(toastShown, (shown) => {
  if (!shown) undoError.value = null
})

/** The toast ran out: its Import and its words go. */
function toastExpired(): void {
  imported.value = null
  undoError.value = null
}

function offerUndo(stamp: string, text: string): void {
  undoError.value = null
  imported.value = { stamp, text, key: ++toastKeys }
}

/** The action bar's Ignore selected: `lines` lines ignored, the Import's stamp. */
function ignored(stamp: string, lines: number): void {
  offerUndo(stamp, `Ignored ${lines} ${lines === 1 ? 'line' : 'lines'}`)
}

async function savedNow(ref: string, edit: KeptEdit | null, also: KeepAlso): Promise<void> {
  const at = dialogTarget.value
  dialogRefusal.value = null
  let stamp: string | null
  try {
    stamp = await store.saveNow(ref, edit, also, openedOn(at))
  } catch (e) {
    // The store keeps the edit before it imports, and words why a line could not go in yet
    // ("Kept for import, but not saved: …"; with no edit, which keeps nothing, "Not saved: …");
    // a failed write leaves its own words in `error`.
    if (dialogTarget.value === at) dialogRefusal.value = store.error ?? messageOf(e)
    return
  }
  if (dialogTarget.value === at) closeDialog()
  if (stamp === null) return
  offerUndo(stamp, `Imported ${at?.mode === 'import' ? at.line.textLabel : ref}`)
}

// --- A failed Import that wrote some of its batches (STAGE-16.10) ---------------------------------

/**
 * The failed Import whose Undo the page offers beside its error (the action bar's): one whose
 * batches wrote lines before a later one failed, while it is still the Import the store's Undo
 * takes. "Imported N of M lines" counts what its error counts. None when the failure wrote nothing
 * ("Nothing was imported" stays the only word) or another Import went in since.
 */
const failedImport = computed(() => {
  const f = store.lastFailure
  return f !== null && f.written > 0 && f.stamp === store.undoStamp ? f : null
})
const undoingFailed = ref(false)
/**
 * The action bar is mounted afresh once that Undo went through: its error said the lines were
 * imported, and they are not any more. The bar keeps the error itself, until its next action.
 */
const barKey = ref(0)

async function undoFailed(): Promise<void> {
  const failed = failedImport.value
  if (failed === null) return
  undoingFailed.value = true
  try {
    await store.undoLast(failed.stamp)
    barKey.value++
  } catch {
    // Refused or failed: the store words it (`undoError`), said once by `storeNote`.
  } finally {
    undoingFailed.value = false
  }
}

async function undoSaved(): Promise<void> {
  const last = imported.value
  if (last === null) return
  try {
    await store.undoLast(last.stamp)
  } catch (e) {
    // On the toast while it shows; a refusal that took it away (nothing left to undo) is the
    // page's note (`storeNote`).
    undoError.value = toastShown.value ? (store.error ?? `Could not undo (${messageOf(e)}).`) : null
    return
  }
  imported.value = null
  undoError.value = null
}
</script>

<template>
  <Card>
    <template #title><PageTitle>Import</PageTitle></template>
    <template #content>
      <div class="flex flex-col gap-4">
        <Message v-if="readFailed && store.error" severity="error">{{ store.error }}</Message>
        <Message v-if="notReceived" severity="warn">
          The shared files could not be received. Save them on the phone, then drop them here or
          choose them.
        </Message>
        <Message v-if="sharedError" severity="error">{{ sharedError }}</Message>
        <Message v-if="actionError" severity="error">{{ actionError }}</Message>
        <FormRefusal :text="storeNote" own-row />
        <p
          v-if="store.undoNote !== null"
          class="text-sm text-gray-600 dark:text-gray-400"
          data-undo-note
        >
          {{ store.undoNote }}
        </p>
        <p v-if="store.refreshing" class="text-gray-500 dark:text-gray-400 text-sm" data-refreshing>
          Updating…
        </p>
        <div v-if="receivedLine || alreadyHere.length > 0" class="flex flex-col gap-1">
          <p v-if="receivedLine">{{ receivedLine }}</p>
          <p v-for="(note, i) in notesOf(alreadyHere, store.sameAs)" :key="i">{{ note }}</p>
        </div>

        <template v-if="ready && !readFailed">
          <template v-if="section === 'start'">
            <ImportResume
              v-if="inReview"
              :waiting="resume.waiting"
              :period="resume.period"
              :holds="holds ?? undefined"
              @continue="continueReview"
            />
            <ImportDropZone :already="alreadyDropped" :staged-as="store.sameAs" @dropped="stage" />
            <ImportedSoFar />
            <ImportRulesList />
          </template>
          <template v-else-if="section === 'accounts'">
            <ImportFileList :files="store.files" @add-files="chooseFiles" />
            <ImportDropZone
              compact
              :already="alreadyDropped"
              :staged-as="store.sameAs"
              @dropped="stage"
            />
            <PartQuestions v-if="bankAsks" :files="store.files" />
            <MoneyLoverAccounts />
          </template>
          <template v-else-if="section === 'review' && store.review !== null">
            <ReviewHeader
              :review="store.review"
              :files="store.files"
              @add-files="chooseFiles"
              @discarded="clearNotes"
            />
            <MoneyLoverAccounts collapsible />
            <ImportPrompts :prompts="store.prompts" />
            <ReviewList :review="store.review" @open="openLine" />
          </template>
          <template v-else-if="section === 'result' && store.result !== null">
            <ImportResult
              :result="store.result"
              @review="reviewWaiting"
              @more="importMore"
              @open="openLine"
            />
          </template>
          <!-- The Undo toast hangs just above the action bar (sticky above it while the bar is
               pinned), and stays when the review empties and the bar goes. Its box has no height
               (h-0 and -mt-4 against the column's gap-4, the toast absolutely placed in it) so showing and hiding it never moves the
               bar on a short review. -->
          <div
            v-if="imported && toastShown"
            class="pointer-events-none sticky z-20 -mt-4 h-0"
            :style="{ bottom: `calc(${barHeight}px + 1rem)` }"
            data-undo-corner
          >
            <div class="absolute bottom-0 left-0 flex">
              <UndoToast
                :key="imported.key"
                :text="undoError ?? imported.text"
                :seconds="UNDO_SECONDS"
                @undo="undoSaved"
                @expire="toastExpired"
              />
            </div>
          </div>
          <!-- A failed Import's Undo (STAGE-16.10), just above the action bar that says the error,
               and kept above it while the review scrolls. -->
          <section
            v-if="section === 'review' && store.review !== null && failedImport"
            aria-label="Undo the failed import"
            class="sticky z-10 flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-(--p-card-background) p-3 shadow-lg dark:border-gray-700"
            :style="{ bottom: `calc(${barHeight}px + 1rem)` }"
            data-failed-import
          >
            <span>Imported {{ failedImport.written }} of {{ failedImport.planned }} lines</span>
            <Button
              v-if="store.canUndo"
              label="Undo this import"
              icon="pi pi-undo"
              outlined
              severity="secondary"
              size="small"
              :loading="undoingFailed"
              @click="undoFailed"
            />
            <span
              v-else-if="store.undoError === null"
              class="text-sm text-gray-600 dark:text-gray-300"
              data-undo-gone
            >
              {{ store.undoBlocked }}
            </span>
          </section>
          <ImportActionBar
            v-if="section === 'review' && store.review !== null"
            :key="barKey"
            :review="store.review"
            :ignored="ignored"
            @height="barHeight = $event"
          />
          <ImportDeviceFiles :open="section === 'start'" />
        </template>
      </div>
      <input
        ref="picker"
        type="file"
        multiple
        accept=".csv,.pdf,text/csv,application/pdf"
        class="hidden"
        tabindex="-1"
        aria-hidden="true"
        @change="picked"
      />
      <TransactionDialog
        :target="dialogTarget"
        :list-account-id="null"
        :refusal="dialogRefusal"
        @close="closeDialog"
        @kept="kept"
        @saved-now="savedNow"
      />
    </template>
  </Card>
</template>
