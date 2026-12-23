<script setup lang="ts">
// A page's error line (MTKR-388, APP-13.3): the text as before, and when it says the database is
// damaged (SQLite's "database disk image is malformed" or "file is not a database"), a button to
// Database repair as well.
import { computed } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { isDamagedDatabaseError } from '@/db/damage'
import { openDatabaseRepair } from '@/recovery/startMode'

const props = withDefaults(
  defineProps<{
    text: string
    /**
     * Whether the error is this device's damaged database. Left out, the text tells: a page's own
     * reads come from this device's database. Settings' sync line says it from the error's kind
     * instead, as a sync's error may come from the remote's copy (APP-13.3).
     */
    damaged?: boolean
  }>(),
  // Undefined, not Vue's `false` for a boolean prop left out: then the text decides.
  { damaged: undefined },
)
const damaged = computed(() => props.damaged ?? isDamagedDatabaseError(props.text))
</script>

<template>
  <Message severity="error" :closable="false">
    <template v-if="!damaged">{{ props.text }}</template>
    <div v-else class="flex flex-col gap-2">
      <span>{{ props.text }}</span>
      <span>
        The database on this device looks damaged. Database repair can save a copy of it and load
        your data again from the remote.
      </span>
      <div>
        <Button
          label="Open Database repair"
          icon="pi pi-wrench"
          severity="secondary"
          size="small"
          @click="openDatabaseRepair()"
        />
      </div>
    </div>
  </Message>
</template>
