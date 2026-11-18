<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import RadioButton from 'primevue/radiobutton'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { INVALID_RING, firstRefused, revealRefusal } from '@/components/refusedSave'
import IconBadge from '@/components/icons/IconBadge.vue'
import ColourPicker from '@/components/accounts/ColourPicker.vue'
import IconPicker from '@/components/accounts/IconPicker.vue'
import { GROUPING_ICON } from '@/components/accounts/groupingForm'
import type { ShortId } from '@/db/shortId'
import { COLOUR_PRESETS } from '@/format/colours'
import type { Icon } from '@/icons/types'
import type { BudgetGroupInput } from '@/budgets/repository'
import type { BudgetGroup, GroupBelow, GroupInside } from '@/budgets/types'
import { useBudgetsStore } from '@/stores/budgets'

/**
 * A budget group in the Budgets page's reorder mode (design §5, §10.1): its
 * name, icon and colour, and its two switches, inside the group and toward
 * the groups below (`groupsBelow`, the ones it can keep things out of). A new
 * group when `group` is null. It hands what was set to the page (`save`),
 * which keeps the switches for Done and saves a look at once; "End group"
 * (`end`) takes an existing group off the page from the period Done names.
 */
const props = defineProps<{
  group: BudgetGroup | null
  inside: GroupInside
  below: GroupBelow
  groupsBelow: { id: ShortId; name: string }[]
}>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{
  save: [look: BudgetGroupInput, inside: GroupInside, below: GroupBelow]
  end: []
}>()

const store = useBudgetsStore()

const name = ref('')
const icon = ref<Icon>(GROUPING_ICON)
const colour = ref<string>(COLOUR_PRESETS[0])
const insideKind = ref<GroupInside>('shared')
const belowKind = ref<GroupBelow['kind']>('shared')
const keptOut = ref<ShortId[]>([])
const submitted = ref(false)
// While the icon dialog is open on top, Escape closes only it.
const iconDialogOpen = ref(false)
/** What the form opened with (JSON): the form has changes when what it would save differs. */
let opened = ''
const snapshot = () =>
  JSON.stringify([
    name.value,
    icon.value,
    colour.value,
    insideKind.value,
    belowKind.value,
    keptOut.value,
  ])

const discardGuard = useDiscardGuard({
  hasChanges: () => snapshot() !== opened,
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

watch(
  visible,
  (open) => {
    if (!open) return
    const g = props.group
    name.value = g?.name ?? ''
    icon.value = g?.icon ?? GROUPING_ICON
    colour.value = g?.colour ?? COLOUR_PRESETS[store.groups.length % COLOUR_PRESETS.length]!
    insideKind.value = props.inside
    belowKind.value = props.below.kind
    // Only the groups below can be kept out of.
    const offered = new Set(props.groupsBelow.map((b) => b.id))
    keptOut.value =
      props.below.kind === 'keep_out' ? props.below.group_ids.filter((id) => offered.has(id)) : []
    submitted.value = false
    opened = snapshot()
    discardGuard.keepEditing()
  },
  { immediate: true },
)

const errors = computed(() => ({
  name: name.value.trim() === '' ? 'Give the group a name.' : null,
  below:
    belowKind.value === 'keep_out' && keptOut.value.length === 0
      ? 'Choose a group to keep out of, or another option.'
      : null,
}))
const shownErrors = computed(() => (submitted.value ? errors.value : { name: null, below: null }))
const refusal = computed(() =>
  firstRefused(shownErrors.value, [
    ['name', 'budget-group-name'],
    ['below', 'group-below-keep_out'],
  ]),
)

const insideChoices: { value: GroupInside; label: string }[] = [
  { value: 'shared', label: 'Shared: it counts in every budget here whose rule it matches' },
  { value: 'once', label: 'Once: it counts only in the first of them, in page order' },
]
const belowChoices = computed<
  { value: GroupBelow['kind']; label: string; disabled: string | null }[]
>(() => [
  { value: 'shared', label: 'Shared: the groups below count it too', disabled: null },
  { value: 'keep_out_all', label: 'Keep it out of every group below', disabled: null },
  {
    value: 'keep_out',
    label: 'Keep it out of the chosen groups below',
    disabled: props.groupsBelow.length === 0 ? 'No group is below this one.' : null,
  },
])

function belowValue(): GroupBelow {
  if (belowKind.value === 'keep_out') return { kind: 'keep_out', group_ids: [...keptOut.value] }
  return { kind: belowKind.value }
}

async function save() {
  submitted.value = true
  if (errors.value.name !== null || errors.value.below !== null) {
    if (refusal.value) await revealRefusal(refusal.value.inputId)
    return
  }
  // The icon as a plain object: the repositories copy what they store.
  const look = { name: name.value.trim(), icon: toRaw(icon.value), colour: colour.value }
  emit('save', look, insideKind.value, belowValue())
  visible.value = false
}

function end() {
  emit('end')
  visible.value = false
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="group ? 'Edit group' : 'New group'"
    :close-on-escape="!iconDialogOpen"
    :draggable="false"
    class="w-[34rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <form class="flex flex-col gap-5" novalidate @submit.prevent="save">
      <div class="flex items-start gap-3">
        <IconBadge :icon="icon" :colour="colour" :fallback="GROUPING_ICON" large class="mt-6" />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <label for="budget-group-name" class="text-sm font-medium">Name</label>
          <InputText
            id="budget-group-name"
            v-model="name"
            autofocus
            maxlength="60"
            autocomplete="off"
            :invalid="!!shownErrors.name"
            :aria-invalid="shownErrors.name ? 'true' : undefined"
            :aria-describedby="shownErrors.name ? 'budget-group-name-error' : undefined"
          />
          <small
            v-if="shownErrors.name"
            id="budget-group-name-error"
            class="text-red-600 dark:text-red-400"
          >
            {{ shownErrors.name }}
          </small>
        </div>
      </div>

      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-sm font-medium">Icon</legend>
        <IconPicker
          v-model="icon"
          v-model:open="iconDialogOpen"
          :colour="colour"
          owner-noun="group"
          :fallback="GROUPING_ICON"
        />
      </fieldset>

      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-sm font-medium">Colour</legend>
        <ColourPicker v-model="colour" />
      </fieldset>

      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-sm font-medium">A transaction inside the group</legend>
        <div v-for="c in insideChoices" :key="c.value" class="flex items-start gap-2">
          <RadioButton
            v-model="insideKind"
            :input-id="`group-inside-${c.value}`"
            name="group-inside"
            :value="c.value"
          />
          <label :for="`group-inside-${c.value}`">{{ c.label }}</label>
        </div>
      </fieldset>

      <fieldset
        class="flex flex-col gap-2"
        :class="shownErrors.below ? INVALID_RING : undefined"
        :aria-invalid="shownErrors.below ? 'true' : undefined"
        :aria-describedby="shownErrors.below ? 'group-below-error' : undefined"
      >
        <legend class="mb-2 text-sm font-medium">
          What the group counts, toward the groups below
        </legend>
        <div v-for="c in belowChoices" :key="c.value" class="flex items-start gap-2">
          <RadioButton
            v-model="belowKind"
            :input-id="`group-below-${c.value}`"
            name="group-below"
            :value="c.value"
            :disabled="c.disabled !== null"
            :aria-describedby="c.disabled ? `group-below-${c.value}-why` : undefined"
          />
          <div class="flex flex-col">
            <label
              :for="`group-below-${c.value}`"
              :class="c.disabled ? 'text-gray-400 dark:text-gray-500' : undefined"
            >
              {{ c.label }}
            </label>
            <small
              v-if="c.disabled"
              :id="`group-below-${c.value}-why`"
              class="text-gray-500 dark:text-gray-400"
            >
              {{ c.disabled }}
            </small>
          </div>
        </div>
        <div v-if="belowKind === 'keep_out'" class="ml-7 flex flex-col gap-2">
          <div v-for="g in groupsBelow" :key="g.id" class="flex items-center gap-2">
            <Checkbox v-model="keptOut" :input-id="`group-below-${g.id}`" :value="g.id" />
            <label :for="`group-below-${g.id}`">{{ g.name }}</label>
          </div>
        </div>
        <small
          v-if="shownErrors.below"
          id="group-below-error"
          class="text-red-600 dark:text-red-400"
        >
          {{ shownErrors.below }}
        </small>
      </fieldset>

      <p v-if="group" class="text-sm text-gray-600 dark:text-gray-300">
        Ending the group takes it off the page; its budgets move below the groups.
      </p>

      <FooterQuestion
        v-if="askingDiscard"
        question="Discard your changes?"
        keep-label="Keep editing"
        confirm-label="Discard"
        @keep="discardGuard.keepEditing"
        @confirm="discardGuard.discard"
      />
      <div v-else class="flex flex-wrap items-center gap-2">
        <FormRefusal :text="refusal?.reason ?? null" />
        <Button
          v-if="group"
          type="button"
          label="End group"
          icon="pi pi-times-circle"
          severity="danger"
          text
          @click="end"
        />
        <span v-if="!refusal" class="flex-1" />
        <Button
          type="button"
          label="Cancel"
          severity="secondary"
          text
          @click="discardGuard.requestClose"
        />
        <Button type="submit" :label="group ? 'Save' : 'Add group'" />
      </div>
    </form>
  </Dialog>
</template>
