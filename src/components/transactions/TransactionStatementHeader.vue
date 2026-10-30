<script setup lang="ts">
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { Account } from '@/db/types'
import MoneyText from '@/components/MoneyText.vue'
import { MUTED } from './rowShared'

/**
 * The head of one account's statement, pinned over the list on the PC (`md` and up): the
 * account's name, how the rows are ordered, and its balance now (`balanceNow`, by the Balances
 * setting: as of today, or with the rows still to come). Shown as soon as the account is known;
 * only the balance waits for its figure (null: nothing in its place). On a phone the account's
 * chip with its balance beside it does this job.
 */
defineProps<{ account: Account; balanceNow: MoneyAmount | null }>()
</script>

<template>
  <div class="hidden items-end justify-between gap-4 pb-2 md:flex" data-statement-header>
    <div class="min-w-0">
      <h2 class="truncate text-lg font-semibold">{{ account.name }}</h2>
      <p class="text-sm" :class="MUTED">
        Statement · rows on the day they happened · balance after each row
      </p>
    </div>
    <div v-if="balanceNow" class="flex shrink-0 flex-col items-end text-sm">
      <span :class="MUTED">balance now</span>
      <MoneyText :amount="balanceNow" signed class="text-base font-semibold" />
    </div>
  </div>
</template>
