<script setup lang="ts">
import Button from 'primevue/button'
import PrimeTag from 'primevue/tag'
import IconBadge from '@/components/icons/IconBadge.vue'
import TagChip from './TagChip.vue'
import NamePills from './NamePills.vue'
import type { TagLook } from '@/tags/look'
import type { RowFact, RowLink, TreeRow } from '@/tags/tree'
import { DERIVED_CLASS } from '@/components/derived'

/**
 * One tag on the Tags page, indented by depth, with its badge and buttons.
 * Detailed: its name and what it links to, then its other names as outlined
 * pills, then its description with its line breaks, then its details
 * (`facts`), each line only when it has any, wrapped rather than cut. Slim:
 * one line, adding the link, the pills and the description from
 * `md`, cut to fit. An archived tag is faint and marked "Archived".
 */
defineProps<{
  row: TreeRow
  look: TagLook
  /** Synonyms and merged names, one outlined pill each. */
  otherNames: readonly string[]
  /** Shown as plain text after the name: no link, the row stays one target. */
  link: RowLink | null
  /** A location's address and radius, a journey's dates: shown on detailed rows. */
  facts: readonly RowFact[]
  detailed: boolean
  duplicate: boolean
  noun: string
  /** Reorder mode: a grip and two arrows instead of Add and Edit (TAGS-16). */
  reordering?: boolean
  canUp?: boolean
  canDown?: boolean
  dragging?: boolean
  dropTarget?: boolean
}>()

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
// An archived tag shows faint, its buttons as usual: listed on request, or as
// the parent of active tags.
const FAINT = 'opacity-60'

const emit = defineEmits<{
  toggle: []
  add: []
  edit: []
  grip: [event: PointerEvent]
  step: [by: -1 | 1]
}>()
</script>

<template>
  <div
    data-drag-item
    class="row-hover flex items-center gap-2 rounded-md py-1 pr-1"
    :class="[
      duplicate ? 'outline-2 outline-amber-400 dark:outline-amber-500' : undefined,
      dragging ? 'opacity-50' : undefined,
      dropTarget ? 'outline-2 outline-(--p-primary-color)' : undefined,
    ]"
    :style="{ paddingLeft: `${Math.min(row.depth, 6) * 1.25}rem` }"
  >
    <!-- The grip drags with a finger too; touching it never scrolls the page. -->
    <span
      v-if="reordering"
      class="inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center text-gray-400 select-none"
      aria-hidden="true"
      @pointerdown="emit('grip', $event)"
      @contextmenu.prevent
    >
      <span class="pi pi-bars" />
    </span>
    <Button
      v-if="row.hasChildren"
      type="button"
      :icon="row.open ? 'pi pi-chevron-down' : 'pi pi-chevron-right'"
      severity="secondary"
      text
      rounded
      size="small"
      :aria-expanded="row.open"
      :aria-label="`${row.open ? 'Collapse' : 'Expand'} ${row.tag.name}`"
      @click="emit('toggle')"
    />
    <span v-else class="w-8 shrink-0" aria-hidden="true" />
    <IconBadge v-bind="look" small :class="row.tag.archived_at_utc ? FAINT : undefined" />
    <div
      class="flex min-w-0 flex-1 flex-col"
      :class="row.tag.archived_at_utc ? FAINT : undefined"
      :data-archived="row.tag.archived_at_utc ? '' : undefined"
    >
      <div class="flex min-w-0 items-center gap-x-2" :class="detailed ? 'flex-wrap' : undefined">
        <span class="font-medium" :class="detailed ? 'break-words' : 'truncate'">
          {{ row.tag.name }}
        </span>
        <!-- A chip, not a link: the row stays one target. -->
        <TagChip
          v-if="link"
          data-link
          :label="link.label"
          :icon="link.look.icon"
          :colour="link.look.colour"
          :fallback="link.look.fallback"
          :deleted="link.deleted"
          :sr-prefix="`${link.role}: `"
          class="shrink-[2]"
          :class="detailed ? 'flex max-w-full' : 'hidden md:flex'"
          :title="`${capitalise(link.role)}: ${link.label}${link.deleted ? ' (deleted)' : ''}`"
        />
        <template v-if="!detailed">
          <!-- Cut at the edge rather than wrapped: the row stays one line. -->
          <NamePills
            v-if="otherNames.length > 0"
            data-names
            :names="otherNames"
            label="Other names"
            one-line
            class="hidden shrink-[3] md:flex"
          />
          <!-- Only the room left over; newlines collapse into the one line. -->
          <span
            v-if="row.tag.description"
            class="hidden min-w-0 flex-1 truncate text-sm text-gray-500 md:block dark:text-gray-400"
            :title="row.tag.description"
          >
            {{ row.tag.description }}
          </span>
        </template>
      </div>
      <template v-if="detailed">
        <NamePills
          v-if="otherNames.length > 0"
          data-names
          :names="otherNames"
          label="Other names"
          class="mt-0.5 flex"
        />
        <p
          v-if="row.tag.description"
          data-description
          class="text-sm break-words whitespace-pre-line text-gray-500 dark:text-gray-400"
        >
          {{ row.tag.description }}
        </p>
        <p
          v-if="facts.length > 0"
          data-facts
          class="text-sm break-words text-gray-500 dark:text-gray-400"
        >
          <template v-for="(fact, i) in facts" :key="i">
            <span v-if="i > 0" aria-hidden="true">{{ ' · ' }}</span>
            <span :class="fact.derived ? DERIVED_CLASS : undefined" :title="fact.title">
              {{ fact.text }}
            </span>
          </template>
        </p>
      </template>
    </div>
    <PrimeTag v-if="row.tag.archived_at_utc" severity="secondary" value="Archived" />
    <PrimeTag v-if="duplicate" severity="warn" value="Duplicate" />
    <template v-if="reordering">
      <Button
        type="button"
        icon="pi pi-arrow-up"
        severity="secondary"
        text
        rounded
        :aria-label="`Move ${row.tag.name} up`"
        :disabled="!canUp"
        :data-move="`${row.tag.id}:up`"
        @click="emit('step', -1)"
      />
      <Button
        type="button"
        icon="pi pi-arrow-down"
        severity="secondary"
        text
        rounded
        :aria-label="`Move ${row.tag.name} down`"
        :disabled="!canDown"
        :data-move="`${row.tag.id}:down`"
        @click="emit('step', 1)"
      />
    </template>
    <template v-else>
      <Button
        type="button"
        label="Add"
        icon="pi pi-plus"
        severity="secondary"
        text
        size="small"
        :aria-label="`Add a ${noun} under ${row.tag.name}`"
        :pt="{ label: { class: 'hidden md:inline' } }"
        @click="emit('add')"
      />
      <Button
        type="button"
        label="Edit"
        icon="pi pi-pencil"
        severity="secondary"
        text
        size="small"
        :aria-label="`Edit ${row.tag.name}`"
        :pt="{ label: { class: 'hidden md:inline' } }"
        @click="emit('edit')"
      />
    </template>
  </div>
</template>
