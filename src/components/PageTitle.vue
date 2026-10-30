<script setup lang="ts">
import { usePageBar } from './pageBar'

/**
 * A page's heading. While the app's top bar shows the page's title (a narrow
 * screen with the nav at the top) it is visible there, not here: the heading
 * stays in the page for screen readers only.
 */
const bar = usePageBar()
</script>

<template>
  <h1 :class="{ 'sr-only': bar.inBar.value }"><slot /></h1>
</template>
