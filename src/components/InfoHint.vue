<script setup lang="ts">
import { ref, useId } from 'vue'
import Button from 'primevue/button'
import Popover from 'primevue/popover'

/**
 * A small "(i)" Button that explains something in a few words. The text shows on mouse hover and
 * keyboard focus, and a click or tap toggles it (a phone has no hover); it closes on leaving, on
 * blur, on Escape and on a tap outside (the Popover does that one). `label` names what it
 * explains ("About Together"). A screen reader gets the text as the Button's description, from a
 * copy that is `hidden` (still found by `aria-describedby`, but not read inline) and teleported to
 * the body, so it is not part of the text of the page around the Button either.
 */
defineProps<{ text: string; label: string }>()

const popover = ref<InstanceType<typeof Popover> | null>(null)
/**
 * Whether the text is shown, kept here and set the moment `show` or `hide` is asked for: the
 * Popover's own `show` event fires only after its enter transition, while a mouseenter and a focus
 * arrive in the same tick and must not open it twice. Its `hide` event resets it, for a close the
 * Popover starts itself (Escape, a tap outside).
 */
const open = ref(false)
/** A click on a hint the mouse or focus already opened keeps it open: it is not a close. */
const hovered = ref(false)
const textId = useId()

function show(event: Event): void {
  if (open.value) return
  open.value = true
  popover.value?.show(event)
}
function hide(): void {
  hovered.value = false
  open.value = false
  popover.value?.hide()
}
function onHidden(): void {
  hovered.value = false
  open.value = false
}
function onEnter(event: Event): void {
  hovered.value = true
  show(event)
}
function onClick(event: Event): void {
  if (open.value && hovered.value) {
    hovered.value = false
    return
  }
  if (open.value) hide()
  else show(event)
}
</script>

<template>
  <span class="inline-flex align-top">
    <Button
      type="button"
      icon="pi pi-info-circle"
      text
      rounded
      severity="secondary"
      size="small"
      class="h-5! w-5! p-0!"
      :pt="{ icon: { class: 'text-sm' } }"
      data-info-hint
      :aria-label="label"
      :aria-describedby="textId"
      :aria-expanded="open"
      @mouseenter="onEnter"
      @mouseleave="hide"
      @focus="onEnter"
      @blur="hide"
      @click="onClick"
      @keydown.esc="hide"
    />
    <Teleport to="body">
      <span :id="textId" hidden>{{ text }}</span>
    </Teleport>
    <Popover ref="popover" role="tooltip" @hide="onHidden">
      <p class="m-0 max-w-64 text-sm">{{ text }}</p>
    </Popover>
  </span>
</template>
