<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import IconBadge from '@/components/icons/IconBadge.vue'
import { ACCOUNT_ICON } from '@/components/accounts/accountForm'
import type { ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import type { Icon, SetIcon } from '@/icons/types'
import { ruleCycle } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import { foldCase, mergedNamesByTag } from '@/tags/otherNames'
import { pickerOptions } from '@/transactions/tagPicking'
import { budgetLook } from './budgetLook'

/**
 * Picks a rule's condition (design §10.4): one search over tags of every
 * kind (live ones; an archived one when its name is typed, as the tag
 * pickers offer it), accounts and other budgets' rules, archived ones
 * marked "(archived)". `owner` is the budget whose rule this is (null: a new
 * budget, or a rule of no budget): it is not offered, and a budget whose
 * rule reaches it is refused with the way it does, the picker staying open.
 */
const props = defineProps<{ owner: ShortId | null }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ pick: [node: RuleNode] }>()

const tags = useTagsStore()
const accounts = useAccountsStore()
const budgets = useBudgetsStore()

const query = ref('')
const error = ref<string | null>(null)

watch(visible, (open) => {
  if (!open) return
  query.value = ''
  error.value = null
})
watch(query, () => (error.value = null))

interface Choice {
  key: string
  node: RuleNode
  label: string
  /** The Button's name: the kind, then the label ("Category Food", "Budget Food"). */
  name: string
  icon: Icon
  colour: string
  fallback: SetIcon
  /** How far a tag sits in its tree, while browsing. */
  depth: number
}

interface Section {
  title: string
  choices: Choice[]
}

const TAG_SECTIONS: { kind: TagKind; title: string; noun: string }[] = [
  { kind: 'category', title: 'Categories', noun: 'Category' },
  { kind: 'merchant', title: 'Merchants', noun: 'Merchant' },
  { kind: 'location', title: 'Places', noun: 'Place' },
  { kind: 'journey', title: 'Journeys', noun: 'Journey' },
  { kind: 'tag', title: 'Tags', noun: 'Tag' },
]

const merged = computed(() => mergedNamesByTag(tags.tags))

const matches = (name: string) => foldCase(name).includes(foldCase(query.value.trim()))

/** Active ones first, then the archived ones, marked. */
function activeFirst<T extends { archived_at_utc: Date | null }>(rows: readonly T[]): T[] {
  return [
    ...rows.filter((r) => r.archived_at_utc === null),
    ...rows.filter((r) => r.archived_at_utc !== null),
  ]
}
const marked = (name: string, archived: Date | null) =>
  archived === null ? name : `${name} (archived)`

/** The budget's latest rule, which its look comes from. */
function latestRule(id: ShortId): RuleNode | null {
  const versions = budgets.versionsOf(id)
  for (let i = versions.length - 1; i >= 0; i--) {
    const settings = versions[i]!.settings
    if (settings !== null) return settings.rule
  }
  return null
}

const sections = computed<Section[]>(() => {
  const out: Section[] = []
  for (const { kind, title, noun } of TAG_SECTIONS) {
    const choices = pickerOptions(tags.tags, kind, query.value, merged.value, []).flatMap(
      (o): Choice[] => {
        if (o.type !== 'tag') return []
        const label = kind === 'tag' ? `#${o.option.label}` : o.option.label
        return [
          {
            key: `tag:${o.option.id}`,
            node: { type: 'tag', id: o.option.id, negated: false },
            label,
            name: `${noun} ${label}`,
            icon: o.option.icon,
            colour: o.option.colour,
            fallback: o.option.fallback,
            depth: o.depth ?? 0,
          },
        ]
      },
    )
    if (choices.length > 0) out.push({ title, choices })
  }
  const accountChoices = activeFirst(accounts.accounts)
    .filter((a) => matches(a.name))
    .map((a): Choice => {
      const label = marked(a.name, a.archived_at_utc)
      return {
        key: `account:${a.id}`,
        node: { type: 'account', id: a.id, negated: false },
        label,
        name: `Account ${label}`,
        icon: a.icon,
        colour: a.colour,
        fallback: ACCOUNT_ICON,
        depth: 0,
      }
    })
  if (accountChoices.length > 0) out.push({ title: 'Accounts', choices: accountChoices })
  const budgetChoices = activeFirst(budgets.budgets)
    .filter((b) => b.id !== props.owner && matches(b.name))
    .map((b): Choice => {
      const label = marked(b.name, b.archived_at_utc)
      const look = budgetLook(b, latestRule(b.id), tags.byId)
      return {
        key: `budget:${b.id}`,
        node: { type: 'budget', id: b.id, negated: false },
        label,
        name: `Budget ${label}`,
        icon: look.icon,
        colour: look.colour,
        fallback: look.fallback,
        depth: 0,
      }
    })
  if (budgetChoices.length > 0) out.push({ title: "Budgets' rules", choices: budgetChoices })
  return out
})

/** Every version's rule of the budget: a cycle through any of them is refused (§4.1). */
function rulesOf(id: ShortId): RuleNode[] {
  return budgets.versionsOf(id).flatMap((v) => (v.settings === null ? [] : [v.settings.rule]))
}

const budgetName = (id: ShortId) => budgets.budgets.find((b) => b.id === id)?.name ?? id

function pick(choice: Choice) {
  error.value = null
  if (choice.node.type === 'budget' && props.owner !== null) {
    const cycle = ruleCycle(props.owner, choice.node, rulesOf)
    if (cycle !== null) {
      error.value = `A budget's rule cannot count the budget itself: ${cycle.map(budgetName).join(' → ')}.`
      return
    }
  }
  emit('pick', choice.node)
  visible.value = false
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="Add a condition"
    :draggable="false"
    class="w-[28rem] max-w-[calc(100vw-2rem)]"
  >
    <div class="flex flex-col gap-3">
      <label for="condition-search" class="text-sm font-medium">
        Find a tag, an account or a budget
      </label>
      <InputText id="condition-search" v-model="query" autofocus autocomplete="off" fluid />
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div class="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
        <section v-for="section in sections" :key="section.title" :aria-label="section.title">
          <h3 class="mb-1 text-xs font-medium text-gray-500 dark:text-gray-400">
            {{ section.title }}
          </h3>
          <ul class="flex flex-col">
            <li v-for="choice in section.choices" :key="choice.key">
              <Button
                type="button"
                text
                severity="secondary"
                class="w-full justify-start!"
                :aria-label="choice.name"
                @click="pick(choice)"
              >
                <span
                  class="flex min-w-0 items-center gap-2"
                  :style="{ paddingLeft: `${choice.depth}rem` }"
                >
                  <IconBadge
                    inline
                    :icon="choice.icon"
                    :colour="choice.colour"
                    :fallback="choice.fallback"
                    class="shrink-0"
                  />
                  <span class="truncate">{{ choice.label }}</span>
                </span>
              </Button>
            </li>
          </ul>
        </section>
        <p v-if="sections.length === 0" class="text-sm text-gray-500 dark:text-gray-400">
          Nothing is called “{{ query.trim() }}”.
        </p>
      </div>
    </div>
  </Dialog>
</template>
