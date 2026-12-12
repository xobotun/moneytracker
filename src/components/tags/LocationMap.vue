<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import type * as Leaflet from 'leaflet'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import { initialView, roundCoordinate, type LatLon } from './mapView'
import { createOsmMap, loadLeaflet, type LeafletModule } from './osm'
import { createPlaceSearch, type PlaceResult, type PlaceSearchDeps } from './placeSearch'

/**
 * An OpenStreetMap map for picking a location's position: a click puts the
 * pin there, the pin can be dragged, and the radius shows as a circle.
 * Leaflet and its tiles load only when the map is shown.
 */
const props = defineProps<{
  latitude: number | null
  longitude: number | null
  radius: number
  /** Where to open when the location has no position yet (an ancestor's). */
  fallback: LatLon | null
  /** Test seam for the place search (fetch, clock). */
  searchDeps?: PlaceSearchDeps
}>()
const emit = defineEmits<{ pick: [latitude: number, longitude: number] }>()

// Place search (Photon): only on a submit, never per keystroke.
const query = ref('')
const results = ref<PlaceResult[] | null>(null)
const searching = ref(false)
const searchNote = ref<string | null>(null)
const searcher = createPlaceSearch(props.searchDeps)

async function runSearch() {
  if (!query.value.trim()) return
  searching.value = true
  searchNote.value = null
  const outcome = await searcher.search(query.value)
  if (!outcome) return // a newer search is on its way
  searching.value = false
  if (outcome.kind === 'offline') {
    results.value = null
    searchNote.value = 'Search needs a connection; click the map instead.'
  } else if (outcome.kind === 'failed') {
    results.value = null
    searchNote.value = 'The search did not work; try again, or click the map.'
  } else {
    results.value = outcome.results
    if (!outcome.results.length) searchNote.value = 'Nothing found.'
  }
}

function choose(result: PlaceResult) {
  emit('pick', result.latitude, result.longitude)
  results.value = null
}

const container = useTemplateRef<HTMLDivElement>('container')
const failed = ref(false)

let L: LeafletModule | null = null
let map: Leaflet.Map | null = null
let pin: Leaflet.Marker | null = null
let circle: Leaflet.Circle | null = null

const position = (): LatLon | null =>
  props.latitude !== null && props.longitude !== null
    ? { latitude: props.latitude, longitude: props.longitude }
    : null

function pick(at: Leaflet.LatLng) {
  emit('pick', roundCoordinate(at.lat), roundCoordinate(at.lng))
}

/** Puts the pin and the circle where the props say, or removes them. */
function draw() {
  if (!L || !map) return
  const at = position()
  if (!at) {
    pin?.remove()
    circle?.remove()
    pin = circle = null
    return
  }
  const latLng = L.latLng(at.latitude, at.longitude)
  if (!pin) {
    pin = L.marker(latLng, {
      draggable: true,
      keyboard: false,
      icon: L.divIcon({ className: 'location-map-pin', iconSize: [18, 18] }),
    })
      .on('dragend', () => pick(pin!.getLatLng()))
      .addTo(map)
    circle = L.circle(latLng, {
      radius: props.radius,
      color: 'var(--p-primary-color)',
      weight: 1,
      fillOpacity: 0.15,
      interactive: false,
    }).addTo(map)
  } else {
    pin.setLatLng(latLng)
    circle!.setLatLng(latLng).setRadius(props.radius)
  }
}

onMounted(async () => {
  try {
    L = await loadLeaflet()
  } catch {
    failed.value = true // offline and never loaded: the coordinates still work
    return
  }
  if (!container.value) return
  const view = initialView(position(), props.radius, props.fallback)
  // The dialog sizes the map after it opens; the map follows its container.
  map = createOsmMap(L, container.value).setView(view.center, view.zoom)
  map.on('click', (event: Leaflet.LeafletMouseEvent) => pick(event.latlng))
  draw()
})

// A position set from outside (typed, "Use my position") brings the view to
// it: zoomed in to the place when the map shows a wide area, else panned to
// it when it is out of sight.
watch(
  () => [props.latitude, props.longitude, props.radius] as const,
  ([lat, lon], [oldLat, oldLon]) => {
    draw()
    if (!map || lat === null || lon === null || (lat === oldLat && lon === oldLon)) return
    const placeView = initialView({ latitude: lat, longitude: lon }, props.radius, null)
    if (map.getZoom() < placeView.zoom - 4) map.setView(placeView.center, placeView.zoom)
    else if (!map.getBounds().contains([lat, lon])) map.panTo([lat, lon])
  },
)

onBeforeUnmount(() => {
  map?.remove()
  map = null
})
</script>

<template>
  <div class="flex flex-col gap-1">
    <!-- Not a form: the map sits inside the tag dialog's form, whose submit would save the tag. -->
    <div class="flex gap-2" role="search">
      <InputText
        v-model="query"
        type="search"
        class="min-w-0 flex-1"
        placeholder="Search for a place or an address"
        aria-label="Search for a place or an address"
        autocomplete="off"
        @keydown.enter.prevent.stop="runSearch"
      />
      <Button
        type="button"
        @click="runSearch"
        label="Search"
        icon="pi pi-search"
        severity="secondary"
        :loading="searching"
        :disabled="!query.trim()"
        aria-label="Search for the place or address"
        :pt="{ label: { class: 'hidden md:inline' } }"
      />
    </div>
    <small v-if="searchNote" class="text-gray-500 dark:text-gray-400">{{ searchNote }}</small>
    <ul v-if="results?.length" class="flex flex-col gap-1" aria-label="Search results">
      <li v-for="(result, index) in results" :key="index">
        <Button
          type="button"
          severity="secondary"
          text
          size="small"
          class="w-full !justify-start text-left"
          :aria-label="`Put the pin at ${result.title}`"
          @click="choose(result)"
        >
          <span class="flex flex-col items-start">
            <span>{{ result.title }}</span>
            <span v-if="result.detail" class="text-xs text-gray-500 dark:text-gray-400">
              {{ result.detail }}
            </span>
          </span>
        </Button>
      </li>
    </ul>
    <div
      ref="container"
      class="location-map h-56 overflow-hidden rounded-md border border-gray-200 dark:border-gray-700"
      role="application"
      aria-label="Map: click to put the location's pin there, or drag the pin"
    />
    <small v-if="failed" class="text-red-600">The map could not load; type the coordinates.</small>
    <small v-else class="text-gray-500 dark:text-gray-400">
      Click the map to put the pin there, or drag the pin. Search uses
      <a href="https://photon.komoot.io" target="_blank" rel="noopener">Photon</a>
      (OpenStreetMap data); only the text you search for is sent.
    </small>
  </div>
</template>

<!-- Not scoped: Leaflet builds the map's DOM itself, outside Vue's scope. -->
<style>
/* The pin: a dot in the primary colour, not Leaflet's image marker. */
.location-map .location-map-pin {
  border: 3px solid white;
  border-radius: 9999px;
  background: var(--p-primary-color);
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.4);
}
</style>
