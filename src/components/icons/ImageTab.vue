<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { getImagesRepository } from '@/db/init'
import { formatBytes } from '@/format/bytes'
import { readPicturesInUse, readPicturesNotInUse, usersText } from '@/components/looksInUse'
import type { PictureInUse, PictureNotInUse } from '@/db/repositories/LooksRepository'
import type { UUID } from '@/db/uuid'
import { encodeRaster } from '@/icons/rasterEncode'
import { imageIcon, type Icon, type SetIcon } from '@/icons/types'
import { UploadError, WARN_IMAGE_BYTES, prepareUpload, type PreparedImage } from '@/icons/upload'
import type { ImageView } from '@/stores/images'
import IconBadge from './IconBadge.vue'
import IconPreview from './IconPreview.vue'
import UndoToast from '@/components/transactions/UndoToast.vue'

/**
 * The icon dialog's Image tab: first the pictures already in use across the
 * app, uploads and words alike, to pick again (TAGS-04.14); then those no
 * owner uses, to pick again or delete (TAGS-04.16); then a picture from a
 * file — a logo, a photo, an SVG — previewed as the badges will show it, then
 * stored (src/icons/upload.ts). `icon` is the icon being chosen, `current`
 * the picture it shows now, if it is an upload.
 */
const props = defineProps<{
  icon: Icon
  current: ImageView | null
  colour: string
  fallback: SetIcon
  active: boolean
}>()
const emit = defineEmits<{ pick: [icon: Icon] }>()

const fileInput = useTemplateRef<HTMLInputElement>('fileInput')
const fileName = ref('')
const prepared = ref<PreparedImage | null>(null)
const error = ref<string | null>(null)
const busy = ref(false)

const preview = computed<ImageView | null>(() =>
  prepared.value ? { url: prepared.value.url, fills: false } : null,
)

/** The pictures in use, read when the tab opens. */
const inUse = ref<PictureInUse[]>([])
const isPicked = (picture: { image: UUID }) =>
  props.icon.kind === 'image' && props.icon.image === picture.image

/** The pictures no owner uses, read with those in use. */
const notInUse = ref<PictureNotInUse[]>([])

/**
 * The ones that may be deleted, each with its names: not the icon being
 * chosen, which the dialog behind holds even before it is saved. An upload
 * has no name of its own, so it is numbered.
 */
const deletable = computed(() => {
  let uploads = 0
  return notInUse.value
    .filter((picture) => !isPicked(picture))
    .map((picture) => {
      if (picture.word !== null) {
        return {
          ...picture,
          label: `Unused word “${picture.word}”`,
          deleteLabel: `Delete the word “${picture.word}”`,
        }
      }
      uploads += 1
      return {
        ...picture,
        label: `Unused picture ${uploads}`,
        deleteLabel: `Delete unused picture ${uploads}`,
      }
    })
})

async function readPictures() {
  const [used, unused] = await Promise.all([readPicturesInUse(), readPicturesNotInUse()])
  inUse.value = used
  notInUse.value = unused
}

/** The picture being deleted, while it is. */
const deleting = ref<UUID | null>(null)

/**
 * Deletes a picture nothing uses, at once: no question (Pavel, MTKR-296: "no
 * prompts about image deletions"), but an Undo for a while (TAGS-04.20). One
 * used since the lists were read is kept (TAGS-04.18) and offers no Undo;
 * either way the lists are read again.
 */
async function remove(image: UUID) {
  if (deleting.value) return
  deleting.value = image
  error.value = null
  try {
    if (await getImagesRepository().deleteUnused(image)) offerUndo(image)
  } catch (e) {
    console.error('Could not delete the picture.', e)
    error.value = 'Could not delete the picture. Try again.'
  } finally {
    await readPictures()
    deleting.value = null
  }
}

// --- Undo right after a delete (TAGS-04.20): the last one, for 10 s, while the tab is open ---

const UNDO_SECONDS = 10
/** The picture the offer brings back; `key` starts a new offer's countdown afresh. */
const undo = ref<{ image: UUID; key: number; text: string; attempt: number } | null>(null)
let undoKeys = 0

function offerUndo(image: UUID) {
  undo.value = { image, key: ++undoKeys, text: 'Picture deleted', attempt: 0 }
}

/** Brings the picture back as it was; nothing to check, as it is at worst one nothing uses. */
async function undoDelete() {
  const offer = undo.value
  if (!offer) return
  try {
    await getImagesRepository().restore(offer.image)
    if (undo.value?.key === offer.key) undo.value = null
    await readPictures()
  } catch (e) {
    console.error('Could not bring the picture back.', e)
    if (undo.value?.key === offer.key) {
      undo.value = {
        ...offer,
        text: 'The picture could not be brought back. Try again.',
        attempt: offer.attempt + 1,
      }
    }
  }
}

const tileClass = (selected: boolean) =>
  selected
    ? 'border-(--p-primary-color)'
    : 'border-transparent hover:bg-gray-100 dark:hover:bg-gray-800'

// The SVG cleaner loads with the tab, so it is ready when a file is chosen.
const cleaner = () => import('@/icons/svgClean')
watch(
  () => props.active,
  async (active) => {
    if (!active) return
    cleaner().catch(() => {}) // a failure shows when a file is chosen
    await readPictures()
  },
  { immediate: true },
)

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // so choosing the same file again reads it again
  if (!file) return
  fileName.value = file.name
  prepared.value = null
  error.value = null
  busy.value = true
  try {
    const { cleanSvg } = await cleaner()
    prepared.value = await prepareUpload(file, { cleanSvg, encodeRaster })
  } catch (e) {
    if (!(e instanceof UploadError)) console.error('Could not read the picture.', e)
    error.value = e instanceof UploadError ? e.message : 'Could not read this file. Try again.'
  } finally {
    busy.value = false
  }
}

async function use() {
  const picture = prepared.value
  if (!picture || busy.value) return
  busy.value = true
  error.value = null
  try {
    emit('pick', imageIcon(await getImagesRepository().put(picture.input)))
  } catch (e) {
    console.error('Could not save the picture.', e)
    error.value = 'Could not save the picture. Try again.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <section v-if="inUse.length > 0" class="flex flex-col gap-1">
      <h3 class="text-sm font-medium text-gray-500 dark:text-gray-400">Pictures in use</h3>
      <div role="group" aria-label="Pictures in use" class="flex flex-wrap gap-1">
        <button
          v-for="picture in inUse"
          :key="picture.image"
          type="button"
          class="flex size-12 cursor-pointer items-center justify-center rounded-md border-2 transition-colors"
          :class="tileClass(isPicked(picture))"
          :aria-label="`Picture used by ${usersText(picture.users)}`"
          :aria-pressed="isPicked(picture)"
          :title="`Used by ${usersText(picture.users)}`"
          @click="emit('pick', imageIcon(picture.image))"
        >
          <IconBadge :icon="imageIcon(picture.image)" :colour="colour" :fallback="fallback" />
        </button>
      </div>
    </section>
    <section v-if="deletable.length > 0" class="flex flex-col gap-1">
      <h3 class="text-sm font-medium text-gray-500 dark:text-gray-400">Pictures not in use</h3>
      <div role="group" aria-label="Pictures not in use" class="flex flex-wrap gap-1">
        <!-- Each picture with its delete under it: a tap on the picture picks it. -->
        <div
          v-for="picture in deletable"
          :key="picture.image"
          class="flex flex-col items-center"
        >
          <button
            type="button"
            class="flex size-12 cursor-pointer items-center justify-center rounded-md border-2 transition-colors"
            :class="tileClass(false)"
            :aria-label="picture.label"
            aria-pressed="false"
            title="Not in use"
            @click="emit('pick', imageIcon(picture.image))"
          >
            <IconBadge :icon="imageIcon(picture.image)" :colour="colour" :fallback="fallback" />
          </button>
          <Button
            type="button"
            icon="pi pi-trash"
            text
            rounded
            size="small"
            severity="secondary"
            title="Delete"
            :aria-label="picture.deleteLabel"
            :loading="deleting === picture.image"
            :disabled="deleting !== null && deleting !== picture.image"
            @click="remove(picture.image)"
          />
        </div>
      </div>
    </section>
    <!-- In the tab, not in a page corner: the dialog covers the page. Ctrl+Z is the dialog's here. -->
    <UndoToast
      v-if="undo"
      :key="undo.key"
      :text="undo.text"
      :seconds="UNDO_SECONDS"
      :attempt="undo.attempt"
      :keys="false"
      @undo="undoDelete"
      @expire="undo = null"
    />
    <p class="text-sm text-gray-500 dark:text-gray-400">
      A logo or any picture: PNG, JPEG, WebP, GIF or SVG. Pictures are scaled down to 256 × 256; an
      SVG stays sharp at any size.
    </p>
    <div class="flex min-w-0 items-center gap-3">
      <Button
        type="button"
        label="Choose a file"
        icon="pi pi-upload"
        severity="secondary"
        aria-label="Choose a picture file"
        :loading="busy && prepared === null"
        @click="fileInput?.click()"
      />
      <span v-if="fileName" class="min-w-0 truncate text-sm" :title="fileName">{{ fileName }}</span>
    </div>
    <input
      ref="fileInput"
      type="file"
      accept="image/*,.svg"
      class="hidden"
      tabindex="-1"
      aria-hidden="true"
      data-image-file
      @change="onFile"
    />

    <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>

    <template v-if="prepared && preview">
      <Message v-if="prepared.warn" severity="warn" :closable="false">
        This picture is {{ formatBytes(prepared.bytes) }}. Every device syncs this picture, so a
        large one slows down every sync; under {{ formatBytes(WARN_IMAGE_BYTES) }} is best.
      </Message>
      <!-- The result and its action side by side. -->
      <div class="flex flex-wrap items-end justify-between gap-3">
        <IconPreview
          :preview="preview"
          :colour="colour"
          :fallback="fallback"
          :label="`Preview of ${fileName}`"
        />
        <Button
          v-if="prepared.warn"
          type="button"
          label="Use it anyway"
          icon="pi pi-check"
          severity="warn"
          :loading="busy"
          :aria-label="`Use ${fileName} anyway, ${formatBytes(prepared.bytes)}`"
          @click="use"
        />
        <Button
          v-else
          type="button"
          label="Use this image"
          icon="pi pi-check"
          :loading="busy"
          :aria-label="`Use ${fileName} as the icon`"
          @click="use"
        />
      </div>
      <p class="text-sm text-gray-500 dark:text-gray-400">
        {{ prepared.input.mediaType === 'image/svg+xml' ? 'SVG' : 'Picture' }},
        {{ prepared.input.width }} × {{ prepared.input.height }}, {{ formatBytes(prepared.bytes) }}
      </p>
    </template>
    <template v-else-if="current && !error && !busy">
      <IconPreview
        :preview="current"
        :colour="colour"
        :fallback="fallback"
        label="The current picture"
      />
      <p class="text-sm text-gray-500 dark:text-gray-400">
        The current picture. Choose a file to replace it.
      </p>
    </template>
  </div>
</template>
