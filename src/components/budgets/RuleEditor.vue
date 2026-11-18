<script setup lang="ts">
import { computed, nextTick, useId, watch } from 'vue'
import Button from 'primevue/button'
import TagChip from '@/components/tags/TagChip.vue'
import TwoStateToggle from '@/components/TwoStateToggle.vue'
import { INVALID_RING } from '@/components/refusedSave'
import { DERIVED_CLASS } from '@/components/derived'
import { ACCOUNT_ICON } from '@/components/accounts/accountForm'
import { KIND_NOUNS } from '@/components/tags/tagForm'
import type { ShortId } from '@/db/shortId'
import type { Icon, SetIcon } from '@/icons/types'
import type { RuleNode } from '@/aggregation/types'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import { effectiveLook } from '@/tags/look'
import ConditionPicker from './ConditionPicker.vue'
import { budgetLook } from './budgetLook'
import { settingsShown } from './budgetForm'
import { ruleSummary, useRuleNames } from './ruleText'
import {
  addBlock,
  addCondition,
  canNest,
  EMPTY_BLOCK,
  emptyBlocks,
  isBlock,
  removeAt,
  rootBlock,
  toggleNot,
  type RuleBlock,
  type RulePath,
} from './ruleTree'

/**
 * The rule editor (design §10.4): a budget's rule, or a salary search's
 * (`owner` null), as a tree of conditions; labelled by the element whose id
 * is `labelledby`. "Count transactions that match all of:" over the root's
 * conditions (`heading` words its start: the salary search's reads "The
 * salary is the first transaction that matches all of:"), each with a
 * "when" / "not" switch and Remove; a block reads "any of" or "not any of" (its own
 * switch) over its own, one step in, and blocks nest down to MAX_DEPTH. A new block
 * holds a "Pick a condition…" row until one is picked; with `refuseEmpty` (a Save was
 * refused) each empty block is marked and says so, and the first one's row takes the
 * id `emptyId`, where the focus goes. A rule
 * starting as Any transaction: the first condition picked replaces it.
 * Under it, the rule in plain words, as a derived value. `picking` is true
 * while the condition picker is open, so a dialog holding the editor leaves
 * Escape to the picker.
 */
const rule = defineModel<RuleNode>({ required: true })
const picking = defineModel<boolean>('picking', { default: false })
const props = withDefaults(
  defineProps<{
    owner: ShortId | null
    labelledby: string
    heading?: string
    refuseEmpty?: boolean
    emptyId?: string
  }>(),
  { heading: 'Count transactions that match' },
)

const tags = useTagsStore()
const accounts = useAccountsStore()
const budgets = useBudgetsStore()
const names = useRuleNames()
const uid = useId()

type Leaf = Exclude<RuleNode, RuleBlock>

type Row =
  | { kind: 'condition'; path: RulePath; level: number; node: Leaf }
  | { kind: 'block'; path: RulePath; level: number; node: RuleBlock }
  | { kind: 'empty'; path: RulePath; level: number; node: RuleBlock }
  | { kind: 'actions'; path: RulePath; level: number; node: RuleBlock }

const root = computed(() => rootBlock(rule.value))

/** The tree as rows, top to bottom: a block's head, its conditions one level in (or the row that picks the first), then its actions. */
const rows = computed<Row[]>(() => {
  const out: Row[] = []
  const walk = (block: RuleBlock, path: RulePath, level: number) => {
    block.children.forEach((child, i) => {
      const at = [...path, i]
      if (isBlock(child)) {
        out.push({ kind: 'block', path: at, level, node: child })
        walk(child, at, level + 1)
        if (child.children.length === 0) {
          out.push({ kind: 'empty', path: at, level: level + 1, node: child })
        }
        out.push({ kind: 'actions', path: at, level: level + 1, node: child })
      } else {
        out.push({ kind: 'condition', path: at, level, node: child })
      }
    })
  }
  walk(root.value, [], 0)
  return out
})

const keyOf = (path: RulePath) => path.join('-')

interface Shown {
  label: string
  /** What Buttons name it by: "Food", "#work", "Wallet", "Eating out's rule". */
  name: string
  look: { icon: Icon; colour: string; fallback: SetIcon } | null
  deleted: boolean
  outlined: boolean
  srPrefix: string | undefined
}

function shown(node: Leaf): Shown {
  const plain = (label: string): Shown => ({
    label,
    name: label,
    look: null,
    deleted: false,
    outlined: false,
    srPrefix: undefined,
  })
  switch (node.type) {
    case 'everything':
      return plain('Any transaction')
    case 'tag': {
      const tag = tags.byId.get(node.id)
      if (tag === undefined) return plain('An unknown tag')
      const label = `${tag.kind === 'tag' ? '#' : ''}${tag.name}`
      return {
        label,
        name: label,
        look: effectiveLook(tag, tags.byId),
        deleted: tag.deleted_at_utc !== null,
        outlined: false,
        srPrefix: `${KIND_NOUNS[tag.kind]}: `,
      }
    }
    case 'account': {
      const account = accounts.byId.get(node.id)
      if (account === undefined) return plain('An unknown account')
      return {
        label: account.name,
        name: account.name,
        look: { icon: account.icon, colour: account.colour, fallback: ACCOUNT_ICON },
        deleted: false,
        outlined: true,
        srPrefix: 'on account: ',
      }
    }
    case 'budget': {
      const budget = budgets.budgets.find((b) => b.id === node.id)
      if (budget === undefined) return plain("An unknown budget's rule")
      const label = `${budget.name}'s rule`
      return {
        label,
        name: label,
        look: budgetLook(budget, ruleShown(budget.id), tags.byId),
        deleted: false,
        outlined: false,
        srPrefix: undefined,
      }
    }
  }
}

/** The rule another budget shows, which its look comes from. */
function ruleShown(id: ShortId): RuleNode | null {
  return settingsShown(budgets.view(id), budgets.versionsOf(id))?.rule ?? null
}

/** A block named by its conditions in plain words, its own "not" left out. */
const blockName = (block: RuleBlock) =>
  `the block “${ruleSummary({ ...block, negated: false }, names)}”`

/** The id of an empty block's row: the first one takes `emptyId`, so a refused Save can focus it. */
const emptyRowId = (path: RulePath) =>
  props.emptyId !== undefined && keyOf(path) === keyOf(emptyBlocks(rule.value)[0] ?? [])
    ? props.emptyId
    : `${uid}-empty-${keyOf(path)}`

/** A lone Any transaction at the top has nothing to remove: it is what an empty rule is. */
function removable(path: RulePath, node: RuleNode): boolean {
  return !(path.length === 1 && node.type === 'everything' && root.value.children.length === 1)
}

const summary = computed(() => ruleSummary(rule.value, names))

// --- Edits ---

/** The block the picker adds to, and the Button that opened it (it gets the focus back). */
let target: RulePath = []
let opener: HTMLElement | null = null

function openPicker(block: RulePath, event: Event) {
  target = block
  opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  picking.value = true
}

watch(picking, async (open) => {
  if (open) return
  await nextTick()
  if (opener?.isConnected) opener.focus()
})

function onPick(node: RuleNode) {
  rule.value = addCondition(rule.value, target, node)
}

function nest(block: RulePath) {
  rule.value = addBlock(rule.value, block)
}

function remove(path: RulePath) {
  rule.value = removeAt(rule.value, path)
}

function flip(path: RulePath) {
  rule.value = toggleNot(rule.value, path)
}

/** One step in per level: pl-3 on a phone, pl-6 from md up. */
const INDENT = 'pl-[calc(var(--level)*0.75rem)] md:pl-[calc(var(--level)*1.5rem)]'
</script>

<template>
  <div
    role="group"
    :aria-labelledby="labelledby"
    :data-rule="rule.type"
    class="flex flex-col gap-2"
  >
    <p class="text-sm">
      {{ heading }} <strong>{{ root.type }}</strong> of:
    </p>
    <ul class="flex flex-col gap-1">
      <li
        v-for="row in rows"
        :key="`${row.kind}:${keyOf(row.path)}`"
        class="flex min-h-9 flex-wrap items-center gap-2"
        :class="INDENT"
        :style="{ '--level': row.level }"
        :data-condition="row.kind === 'condition' ? keyOf(row.path) : undefined"
        :data-block="row.kind === 'block' ? keyOf(row.path) : undefined"
      >
        <template v-if="row.kind === 'condition'">
          <template v-if="row.node.type !== 'everything'">
            <TwoStateToggle
              :model-value="row.node.negated"
              off-label="when"
              on-label="not"
              :ariaLabel="`${shown(row.node).name}: when or not`"
              :data-not="keyOf(row.path)"
              @update:model-value="flip(row.path)"
            />
          </template>
          <TagChip
            v-if="shown(row.node).look"
            class="flex"
            :label="shown(row.node).label"
            :icon="shown(row.node).look!.icon"
            :colour="shown(row.node).look!.colour"
            :fallback="shown(row.node).look!.fallback"
            :deleted="shown(row.node).deleted"
            :outlined="shown(row.node).outlined"
            :sr-prefix="shown(row.node).srPrefix"
          />
          <span v-else class="text-sm">{{ shown(row.node).label }}</span>
          <Button
            v-if="removable(row.path, row.node)"
            type="button"
            label="Remove"
            icon="pi pi-times"
            severity="secondary"
            text
            size="small"
            class="ml-auto"
            :aria-label="`Remove ${shown(row.node).name}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            @click="remove(row.path)"
          />
        </template>
        <template v-else-if="row.kind === 'block'">
          <TwoStateToggle
            :model-value="row.node.negated"
            :off-label="`${row.node.type} of`"
            :on-label="`not ${row.node.type} of`"
            :ariaLabel="`${blockName(row.node)}: ${row.node.type} of or not ${row.node.type} of`"
            :data-not="keyOf(row.path)"
            @update:model-value="flip(row.path)"
          />
          <Button
            type="button"
            label="Remove"
            icon="pi pi-times"
            severity="secondary"
            text
            size="small"
            class="ml-auto"
            :aria-label="`Remove ${blockName(row.node)}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            @click="remove(row.path)"
          />
        </template>
        <template v-else-if="row.kind === 'empty'">
          <Button
            :id="emptyRowId(row.path)"
            type="button"
            label="Pick a condition…"
            icon="pi pi-plus"
            severity="secondary"
            text
            size="small"
            :class="refuseEmpty ? INVALID_RING : undefined"
            :data-empty-block="keyOf(row.path)"
            :aria-invalid="refuseEmpty ? 'true' : undefined"
            aria-label="Pick a condition for this block"
            @click="openPicker(row.path, $event)"
          />
          <small v-if="refuseEmpty" data-empty-refusal class="text-red-600 dark:text-red-400">
            {{ EMPTY_BLOCK }}
          </small>
        </template>
        <template v-else>
          <Button
            type="button"
            label="Add condition"
            icon="pi pi-plus"
            severity="secondary"
            text
            size="small"
            :data-add-condition="keyOf(row.path)"
            :aria-label="`Add a condition to ${blockName(row.node)}`"
            @click="openPicker(row.path, $event)"
          />
          <Button
            v-if="canNest(row.path)"
            type="button"
            label="Add block"
            icon="pi pi-sitemap"
            severity="secondary"
            text
            size="small"
            :data-add-block="keyOf(row.path)"
            :aria-label="`Add a block to ${blockName(row.node)}`"
            @click="nest(row.path)"
          />
        </template>
      </li>
    </ul>
    <div class="flex flex-wrap gap-2">
      <Button
        type="button"
        label="Add condition"
        icon="pi pi-plus"
        severity="secondary"
        text
        size="small"
        data-add-condition=""
        @click="openPicker([], $event)"
      />
      <Button
        type="button"
        label="Add block"
        icon="pi pi-sitemap"
        severity="secondary"
        text
        size="small"
        data-add-block=""
        @click="nest([])"
      />
    </div>
    <p data-rule-summary class="text-sm" :class="DERIVED_CLASS" title="Worked out from the rule">
      {{ summary }}
    </p>
    <ConditionPicker v-model:visible="picking" :owner="props.owner" @pick="onPick" />
  </div>
</template>
