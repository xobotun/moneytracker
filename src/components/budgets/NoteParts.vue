<script setup lang="ts">
import MoneyText from '@/components/MoneyText.vue'
import type { NotePart } from './budgetForm'

/** Words and amounts in a row: an amount goes through MoneyText, so Hide amounts holds. */
defineProps<{ parts: NotePart[] }>()
</script>

<template>
  <template v-for="(part, i) in parts" :key="i">
    <template v-if="typeof part === 'string'">{{ part }}</template>
    <MoneyText v-else :amount="part" />
  </template>
</template>
