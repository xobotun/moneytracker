<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { useCloseOnEscape } from '@/components/budgets/closeOnEscape'
import { momentAt, type LocalMoment } from '@/db/LocalMoment'
import type { BalanceCorrection } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { FALLBACK_ZONE, deviceZone } from '@/db/SyncedSettingKey'
import { useTransactionsStore } from '@/stores/transactions'
import {
  correctionFormOf,
  correctionPatch,
  formMoment,
  formRefusal,
  newCorrectionForm,
  type CorrectionForm,
} from '@/transactions/correctionForm'
import CorrectionFields from './CorrectionFields.vue'

/**
 * Edit a balance correction (docs/plans/2026-11-29-balance-corrections-design.md §5), opened from
 * its row in the Transactions list: its fields (`CorrectionFields`), whose account stays. A new
 * correction is entered in the new-transaction dialog, its fourth kind (MTKR-313, ACCT-07.17).
 * Save is refused until an amount is typed. It can be deleted, after a question in the footer;
 * the page offers Undo (`deleted`). It is not kept in the page's address (ACCT-07.19).
 */
const props = defineProps<{
  /** The correction to edit. */
  correction: BalanceCorrection | null
}>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ deleted: [id: UUID] }>()

const transactions = useTransactionsStore()

const form = ref<CorrectionForm>(newCorrectionForm())
/** The device's zone (one reader: the synced settings' `deviceZone`). */
const ownZone = () => deviceZone() ?? FALLBACK_ZONE
/** The moment the dialog opened. */
const now = shallowRef<LocalMoment>(momentAt(new Date(), ownZone()))
const submitted = ref(false)
const saving = ref(false)
const confirmingDelete = ref(false)
const error = ref<string | null>(null)
/** Why the amount, date or time text is no value, by input id (each field says it). */
const unparsed = ref(new Map<string, string>())
/** The calendar or the category's list is open: Escape closes it, not the dialog. */
const popupOpen = ref(false)
const closeOnEscape = useCloseOnEscape(() => popupOpen.value)
const fields = ref<{ commit(): void } | null>(null)

let opened = ''
const discardGuard = useDiscardGuard({
  hasChanges: () => JSON.stringify(form.value) !== opened,
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

watch(
  visible,
  (open) => {
    if (!open) return
    form.value = props.correction ? correctionFormOf(props.correction) : newCorrectionForm()
    opened = JSON.stringify(form.value)
    now.value = momentAt(new Date(), ownZone())
    submitted.value = false
    saving.value = false
    confirmingDelete.value = false
    popupOpen.value = false
    error.value = null
    unparsed.value = new Map()
    discardGuard.keepEditing()
  },
  { immediate: true },
)

const moment = computed(() =>
  formMoment(form.value, { stored: props.correction?.corrected_at ?? null, now: now.value }),
)
const refusal = computed(() => (submitted.value ? formRefusal(form.value) : null))

function onUnparsed(inputId: string, reason: string | null) {
  const next = new Map(unparsed.value)
  if (reason === null) next.delete(inputId)
  else next.set(inputId, reason)
  unparsed.value = next
}

async function save() {
  fields.value?.commit()
  submitted.value = true
  const c = props.correction
  if (c === null || formRefusal(form.value) !== null || unparsed.value.size > 0) return
  saving.value = true
  error.value = null
  try {
    await transactions.updateCorrection(c.id, correctionPatch(c, form.value, moment.value))
    visible.value = false
  } catch (e) {
    error.value = `Could not save the correction. ${(e as Error).message}`
  } finally {
    saving.value = false
  }
}

async function remove() {
  const c = props.correction
  if (!c) return
  saving.value = true
  error.value = null
  try {
    await transactions.removeCorrection(c.id)
    visible.value = false
    emit('deleted', c.id)
  } catch (e) {
    error.value = `Could not delete the correction. ${(e as Error).message}`
    confirmingDelete.value = false
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    header="Edit balance correction"
    :draggable="false"
    :close-on-escape="closeOnEscape"
    class="w-[30rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <form class="flex flex-col gap-5" novalidate data-correction-form @submit.prevent="save">
      <CorrectionFields
        ref="fields"
        :form="form"
        :account-id="correction?.account_id ?? null"
        :correction="correction"
        :now="now"
        :submitted="submitted"
        :unparsed="unparsed"
        @change="(edit) => (form = edit(form))"
        @unparsed="onUnparsed"
        @popup="popupOpen = $event"
      />

      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>

      <div data-form-footer :class="STICKY_FOOTER">
        <FooterQuestion
          v-if="askingDiscard"
          question="Discard your changes?"
          keep-label="Keep editing"
          confirm-label="Discard"
          @keep="discardGuard.keepEditing"
          @confirm="discardGuard.discard"
        />
        <div
          v-else-if="confirmingDelete && correction"
          class="flex flex-col gap-3 rounded-md border border-red-300 p-3 dark:border-red-800"
          role="alert"
        >
          <p>Delete this correction? The balances after it go back to the sum of the rows.</p>
          <div class="flex justify-end gap-2">
            <Button
              type="button"
              label="Keep it"
              severity="secondary"
              text
              @click="confirmingDelete = false"
            />
            <Button
              type="button"
              label="Delete correction"
              severity="danger"
              :loading="saving"
              @click="remove"
            />
          </div>
        </div>
        <div v-else class="flex flex-wrap items-center gap-2">
          <FormRefusal :text="refusal" own-row />
          <Button
            type="button"
            label="Delete"
            icon="pi pi-trash"
            severity="danger"
            text
            aria-label="Delete the correction"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving"
            @click="confirmingDelete = true"
          />
          <div class="ml-auto flex gap-2">
            <Button
              type="button"
              label="Cancel"
              severity="secondary"
              text
              @click="discardGuard.requestClose"
            />
            <Button type="submit" label="Save" :loading="saving" />
          </div>
        </div>
      </div>
    </form>
  </Dialog>
</template>
