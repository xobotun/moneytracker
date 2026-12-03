<script setup lang="ts">
import { computed } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import { useAccountsStore } from '@/stores/accounts'
import { amountPieces } from './waitWords'

/**
 * One of the review's own sentences (`ReviewLine.why`, `default_text`) with every amount in it
 * drawn through `MoneyText`, so Hide amounts holds inside the words too (`amountPieces`). The
 * currencies it looks for are the accounts' and `currency`, the line's own, which also stands for
 * a decimal number written without one.
 */
const props = defineProps<{ text: string; currency?: string | null }>()

const accounts = useAccountsStore()
const pieces = computed(() => {
  // The line's own currency first: a symbol two currencies share ("$") is read as the line's.
  const codes = new Set<string>(props.currency ? [props.currency] : [])
  for (const a of accounts.accounts) codes.add(a.balance.currency)
  return amountPieces(props.text, [...codes], props.currency ?? null)
})
</script>

<template>
  <template v-for="(piece, i) in pieces" :key="i">
    <template v-if="typeof piece === 'string'">{{ piece }}</template>
    <MoneyText v-else :amount="piece" class="whitespace-nowrap" />
  </template>
</template>
