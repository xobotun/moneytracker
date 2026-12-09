<script setup lang="ts">
// The band of the statement's page a PDF line sits in (design §12): the staged file's bytes, drawn
// by pdf.js, with the bank's raw line as its alternative text. It shows nothing while the PDF is
// not staged, and when drawing fails (the raw line is shown beside it anyway).
import { nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { getImportStagingRepository, initStagingDatabase } from '@/db/init'
import type { UUID } from '@/db/uuid'
import { loadPdfjs, renderArea } from '@/import/pdfText'

const props = defineProps<{
  fileId: UUID
  area: { page: number; top: number; bottom: number }
  alt: string
}>()

const canvas = shallowRef<HTMLCanvasElement | null>(null)
const host = ref<HTMLElement | null>(null)
let run = 0

async function draw() {
  const mine = ++run
  canvas.value = null
  try {
    await initStagingDatabase()
    const bytes = await getImportStagingRepository().content(props.fileId)
    if (mine !== run || bytes === null) return
    // `renderArea` copies the bytes itself; only a view onto part of a larger buffer is cut out first.
    const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    const buffer = (
      whole
        ? bytes.buffer
        : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    ) as ArrayBuffer
    const drawn = await renderArea(buffer, props.area, await loadPdfjs())
    if (mine !== run) return
    canvas.value = drawn
    await nextTick()
    if (mine !== run) return
    // The canvas is pdf.js's own element: it goes into the page as it is, an image of the row.
    drawn.setAttribute('role', 'img')
    drawn.setAttribute('aria-label', props.alt)
    drawn.setAttribute('data-pdf-crop', '')
    // The crop is read, so it is shown larger than the PDF whatever the dialog's width: `renderArea`
    // draws at three times the PDF's size, half the canvas's pixels is 1.5 times it (crisp on a 2x
    // screen). The band scrolls sideways where it is wider than its column. One rule for every width.
    drawn.style.width = `${drawn.width / 2}px`
    drawn.className = 'max-w-none rounded-md border border-gray-200 bg-white dark:border-gray-700'
    host.value?.replaceChildren(drawn)
  } catch (e) {
    // No crop: the raw line beside it says the same in text. The log names no file or value.
    console.warn("Could not draw the PDF's line.", e)
  }
}

watch(() => [props.fileId, props.area.page, props.area.top, props.area.bottom], draw, {
  immediate: true,
})
onBeforeUnmount(() => {
  run++
})
</script>

<template>
  <div v-if="canvas !== null" ref="host" class="overflow-x-auto"></div>
</template>
