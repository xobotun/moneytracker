<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import FormRefusal from '@/components/FormRefusal.vue'
import AccountPicker from '@/components/transactions/dialog/AccountPicker.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import type { ShortId } from '@/db/shortId'
import { hasBulkFields, type BulkFields } from '@/import/bulkEdit'
import { useImportStore, type BulkEditResult } from '@/stores/importReview'

/**
 * The bulk edit of the ticked lines (MTKR-350, STAGE-02.7): Account from, Account to, Merchant and
 * Category, each empty and reading "Unchanged" until one is given; never an amount or a time.
 * Apply gives the store's `bulkEdit` the lines and the fields given and hands its result up
 * (`done`), which the bar words; a failed write stays here, said by the dialog.
 */
const props = defineProps<{ refs: readonly string[] }>()
const emit = defineEmits<{ done: [result: BulkEditResult]; close: [] }>()

const store = useImportStore()
const visible = ref(true)
const from = ref<ShortId | null>(null)
const to = ref<ShortId | null>(null)
const merchant = ref<ShortId | null>(null)
const category = ref<ShortId | null>(null)
const busy = ref(false)
const failure = ref<string | null>(null)

const fields = computed<BulkFields>(() => ({
  ...(from.value === null ? {} : { from: from.value }),
  ...(to.value === null ? {} : { to: to.value }),
  ...(merchant.value === null ? {} : { merchant: merchant.value }),
  ...(category.value === null ? {} : { category: category.value }),
}))
const given = computed(() => hasBulkFields(fields.value))
const UNCHANGED = 'Unchanged'
const LABEL = 'text-sm font-medium'
/** The empty picker's words read as a placeholder, not as a value. */
const FAINT = 'placeholder:text-(--p-inputtext-placeholder-color)'
const IDS = { from: 'bulk-from', to: 'bulk-to', merchant: 'bulk-merchant', category: 'bulk-category' }

function hide(open: boolean): void {
  if (open) return
  visible.value = false
  emit('close')
}

async function apply(): Promise<void> {
  if (!given.value || busy.value) return
  busy.value = true
  failure.value = null
  try {
    const result = await store.bulkEdit(props.refs, fields.value, { later: true })
    visible.value = false
    emit('done', result)
    emit('close')
  } catch (e) {
    failure.value = `Could not edit the lines (${e instanceof Error ? e.message : String(e)}).`
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="`Edit ${refs.length} selected ${refs.length === 1 ? 'line' : 'lines'}`"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
    @update:visible="hide"
  >
    <div class="flex flex-col gap-3" data-bulk-edit>
      <p class="text-sm text-gray-600 dark:text-gray-300">
        Only the fields you fill change; each “Unchanged” field stays as it is on every line. A
        line that cannot take all of them is left as it is.
      </p>
      <div class="flex flex-col gap-1">
        <label :id="`${IDS.from}-label`" :for="IDS.from" :class="LABEL">Account from</label>
        <div class="flex items-center gap-1">
          <AccountPicker
            class="min-w-0 flex-1"
            v-model="from"
            variant="field"
            :input-id="IDS.from"
            :labelledby="`${IDS.from}-label`"
            :empty-text="UNCHANGED"
          />
          <Button
            icon="pi pi-times"
            text
            severity="secondary"
            aria-label="Back to Unchanged for Account from"
            title="Back to Unchanged"
            :class="{ invisible: from === null }"
            :tabindex="from === null ? -1 : undefined"
            @click="from = null"
          />
        </div>
      </div>
      <div class="flex flex-col gap-1">
        <label :id="`${IDS.to}-label`" :for="IDS.to" :class="LABEL">Account to</label>
        <div class="flex items-center gap-1">
          <AccountPicker
            class="min-w-0 flex-1"
            v-model="to"
            variant="field"
            :input-id="IDS.to"
            :labelledby="`${IDS.to}-label`"
            :empty-text="UNCHANGED"
          />
          <Button
            icon="pi pi-times"
            text
            severity="secondary"
            aria-label="Back to Unchanged for Account to"
            title="Back to Unchanged"
            :class="{ invisible: to === null }"
            :tabindex="to === null ? -1 : undefined"
            @click="to = null"
          />
        </div>
      </div>
      <div class="flex flex-col gap-1">
        <label :for="IDS.merchant" :class="LABEL">Merchant</label>
        <div class="flex items-center gap-1">
          <TagPicker
            class="min-w-0 flex-1"
            v-model="merchant"
            kind="merchant"
            :pending="[]"
            no-create
            :input-id="IDS.merchant"
            :placeholder="UNCHANGED"
            :input-class="FAINT"
          />
          <Button
            icon="pi pi-times"
            text
            severity="secondary"
            aria-label="Back to Unchanged for Merchant"
            title="Back to Unchanged"
            :class="{ invisible: merchant === null }"
            :tabindex="merchant === null ? -1 : undefined"
            @click="merchant = null"
          />
        </div>
      </div>
      <div class="flex flex-col gap-1">
        <label :for="IDS.category" :class="LABEL">Category</label>
        <div class="flex items-center gap-1">
          <TagPicker
            class="min-w-0 flex-1"
            v-model="category"
            kind="category"
            :pending="[]"
            no-create
            :input-id="IDS.category"
            :placeholder="UNCHANGED"
            :input-class="FAINT"
          />
          <Button
            icon="pi pi-times"
            text
            severity="secondary"
            aria-label="Back to Unchanged for Category"
            title="Back to Unchanged"
            :class="{ invisible: category === null }"
            :tabindex="category === null ? -1 : undefined"
            @click="category = null"
          />
        </div>
      </div>
      <FormRefusal :text="failure" own-row />
    </div>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <Button label="Cancel" text severity="secondary" @click="hide(false)" />
        <Button label="Apply" :disabled="!given || busy" :loading="busy" @click="apply" />
      </div>
    </template>
  </Dialog>
</template>
