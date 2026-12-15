import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { ImagesRepository } from '@/db/repositories/ImagesRepository'
import { LooksRepository } from '@/db/repositories/LooksRepository'
import type { UUID } from '@/db/uuid'
import { primeIcon } from '@/icons/sets'
import { emojiIcon, imageIcon, type Icon } from '@/icons/types'
import { wordSource, wordSvg, type WordSettings } from '@/icons/wordSvg'
import { button, input, pageText, settle, stubBrowser, type } from '@/components/tags/__tests__/dom'
import IconDialog from '../IconDialog.vue'

// Real repository over an in-memory database. The browser-only parts are
// replaced at their module boundary: the emoji library (a button that picks
// 🛒) and the canvas encoder (jsdom has no canvas).
let imagesRepo: ImagesRepository
let looksRepo: LooksRepository
vi.mock('@/db/init', () => ({
  getImagesRepository: () => imagesRepo,
  getLooksRepository: () => looksRepo,
}))

const { mountEmojiPicker, encodeRaster } = vi.hoisted(() => ({
  mountEmojiPicker: vi.fn(
    (host: HTMLElement, options: { dark: boolean; onPick(emoji: string): void }) => {
      const pick = document.createElement('button')
      pick.type = 'button'
      pick.textContent = '🛒'
      pick.setAttribute('aria-label', 'stub emoji 🛒')
      pick.addEventListener('click', () => options.onPick('🛒'))
      host.append(pick)
      return () => pick.remove()
    },
  ),
  encodeRaster: vi.fn(async (_file: Blob) => ({
    mediaType: 'image/png' as const,
    content: 'iVBORw0KGgoAAAANSUhEUg==',
    side: 64,
  })),
}))
vi.mock('@/icons/emojiPicker', () => ({ mountEmojiPicker }))
vi.mock('@/icons/rasterEncode', () => ({ encodeRaster }))

const RED = '#e30613'
const WORD: WordSettings = {
  text: 'C&A',
  font: 'serif',
  bold: true,
  colour: '#ffffff',
  background: '#1d4ed8',
}

/** An SVG of about `bytes`, padded with paths that survive cleaning. */
function svgOf(bytes: number): string {
  const path = '<path d="M0 0L1 1L2 2L3 3L4 4L5 5L6 6L7 7L8 8L9 9"/>'
  const paths = path.repeat(Math.ceil(bytes / path.length))
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${paths}</svg>`
}

/** Waits until `check` passes: lazy chunks load on the first use. */
async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await settle()
  }
}

describe('IconDialog', () => {
  let db: Database
  let pinia: Pinia
  let wrapper: VueWrapper | null = null
  const icon = ref<Icon>(primeIcon('shop'))
  const visible = ref(false)

  beforeAll(stubBrowser)
  afterAll(() => vi.unstubAllGlobals())

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    imagesRepo = new ImagesRepository(db)
    looksRepo = new LooksRepository(db)
    mountEmojiPicker.mockClear()
    encodeRaster.mockClear()
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    await db.close()
  })

  async function open(start: Icon) {
    icon.value = start
    visible.value = true
    const Host = defineComponent(
      () => () =>
        h(IconDialog, {
          icon: icon.value,
          'onUpdate:icon': (next: Icon) => (icon.value = next),
          visible: visible.value,
          'onUpdate:visible': (next: boolean) => (visible.value = next),
          colour: RED,
          ownerNoun: 'merchant',
          fallback: primeIcon('shop'),
        }),
    )
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }

  const selectedTab = () =>
    document.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim()

  /** The id of the picture the dialog picked. */
  function pickedImage(): UUID {
    if (icon.value.kind !== 'image') throw new Error(`picked ${JSON.stringify(icon.value)}`)
    return icon.value.image
  }

  async function showTab(name: string) {
    const tab = [...document.querySelectorAll<HTMLElement>('[role=tab]')].find(
      (t) => t.textContent?.trim() === name,
    )!
    tab.click()
    await settle()
  }

  /** The panel a tab shows: the others are hidden. */
  const shownPanel = () =>
    [...document.querySelectorAll<HTMLElement>('[role=tabpanel]')].find(
      (p) => p.style.display !== 'none',
    )!

  async function chooseFile(file: File) {
    const field = document.querySelector<HTMLInputElement>('input[data-image-file]')!
    Object.defineProperty(field, 'files', { value: [file], configurable: true })
    field.dispatchEvent(new Event('change'))
    await settle()
  }

  it('picks a pack icon from the Icons tab, and closes', async () => {
    await open(primeIcon('shop'))
    expect(pageText()).toContain('Choose an icon')
    expect(selectedTab()).toBe('Icons')
    const search = document.querySelector<HTMLInputElement>('input[aria-label="Search icons"]')!
    search.value = 'eur'
    search.dispatchEvent(new Event('input'))
    await settle()
    const found = [...document.querySelectorAll('[role=group][aria-label="PrimeIcons"] button')]
    expect(found.map((b) => b.getAttribute('aria-label'))).toEqual(['euro'])
    ;(found[0] as HTMLButtonElement).click()
    await settle()
    expect(icon.value).toEqual(primeIcon('euro'))
    expect(visible.value).toBe(false)
  })

  it('switches tabs', async () => {
    await open(primeIcon('shop'))
    await showTab('Text')
    expect(selectedTab()).toBe('Text')
    expect(shownPanel().contains(input('icon-word-text'))).toBe(true)
    await showTab('Image')
    expect(selectedTab()).toBe('Image')
    expect(shownPanel().textContent).toContain('Choose a file')
    await showTab('Icons')
    expect(shownPanel().querySelector('input[aria-label="Search icons"]')).not.toBeNull()
  })

  it('gives every tab a panel labelled by it', async () => {
    await open(primeIcon('shop'))
    const tabs = [...document.querySelectorAll<HTMLElement>('[role=tab]')]
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Icons', 'Emoji', 'Text', 'Image'])
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls')!)
      expect(panel?.getAttribute('role')).toBe('tabpanel')
      expect(panel!.getAttribute('aria-labelledby')).toBe(tab.id)
    }
  })

  it('loads the emoji picker only when its tab opens, and picks an emoji', async () => {
    await open(primeIcon('shop'))
    expect(mountEmojiPicker).not.toHaveBeenCalled()
    await showTab('Emoji')
    await until(() => mountEmojiPicker.mock.calls.length > 0)
    expect(mountEmojiPicker.mock.calls[0]![1].dark).toBe(false)
    button('stub emoji 🛒').click()
    await settle()
    expect(icon.value).toEqual(emojiIcon('🛒'))
    expect(visible.value).toBe(false)
  })

  it('opens an emoji on the Emoji tab', async () => {
    await open(emojiIcon('🍕'))
    expect(selectedTab()).toBe('Emoji')
    await until(() => mountEmojiPicker.mock.calls.length > 0)
  })

  it('saves a word as a picture that keeps its settings', async () => {
    await open(primeIcon('shop'))
    await showTab('Text')
    // A new word starts on the owner's colour, in a readable text colour.
    expect(button('Use this word').disabled).toBe(true)
    await type('icon-word-text', 'C&A')
    button('Serif').click()
    await settle()
    input('icon-word-bold').click() // bold is on for a new word: this turns it off
    await settle()
    button('Use the word C&A as the icon').click()
    await until(() => icon.value.kind === 'image')

    const settings: WordSettings = {
      text: 'C&A',
      font: 'serif',
      bold: false,
      colour: '#ffffff',
      background: RED,
    }
    const image = await imagesRepo.get(pickedImage())
    expect(image).toMatchObject({
      media_type: 'image/svg+xml',
      content: wordSvg(settings),
      width: 256,
      height: 256,
      source: wordSource(settings),
    })
    expect(visible.value).toBe(false)
  })

  it('resets the background to the owner’s colour and the text to a readable one', async () => {
    await open(primeIcon('shop'))
    await showTab('Text')
    await type('icon-word-text', 'SAS')
    const swatch = (legend: string, name: string) =>
      [...shownPanel().querySelectorAll('fieldset')]
        .find((f) => f.querySelector('legend')?.textContent?.trim() === legend)!
        .querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
    const preview = () =>
      decodeURIComponent(shownPanel().querySelector('img')!.getAttribute('src')!)
    const resetBackground = () => button("Use the merchant's colour as background")
    const resetText = () => button('Use a readable text colour')

    // A new word: both colours are what Reset would give, so neither shows one.
    expect(resetBackground).toThrow()
    expect(resetText).toThrow()
    expect(pageText()).toContain("The merchant's colour")
    expect(pageText()).toContain('Readable on the background')

    // A light background: the text, still the readable colour, follows to dark ink.
    swatch('Background', 'amber').click()
    await settle()
    expect(preview()).toContain('fill="#f59e0b"/>')
    expect(preview()).toContain('fill="#111827"')
    expect(resetText).toThrow()

    // A picked text colour stays when the background changes back.
    swatch('Text colour', 'blue').click()
    await settle()
    resetBackground().click()
    await settle()
    expect(preview()).toContain(`fill="${RED}"/>`)
    expect(preview()).toContain('fill="#3b82f6"')
    expect(resetBackground).toThrow()

    resetText().click()
    await settle()
    expect(preview()).toContain('fill="#ffffff"')
    expect(resetText).toThrow()
  })

  it('reopens a word on the Text tab with its settings', async () => {
    const id = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: wordSvg(WORD),
      width: 256,
      height: 256,
      source: wordSource(WORD),
    })
    await open(imageIcon(id))
    expect(selectedTab()).toBe('Text')
    expect(input('icon-word-text').value).toBe('C&A')
    expect(button('Serif').getAttribute('aria-pressed')).toBe('true')
    expect(input('icon-word-bold').checked).toBe(true)
    // Its colours, not the owner's.
    expect(shownPanel().querySelector('img')!.getAttribute('src')).toContain(
      encodeURIComponent('#1d4ed8'),
    )
  })

  it('opens an uploaded picture on the Image tab, showing it', async () => {
    const svg = svgOf(100)
    const id = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: svg,
      width: 10,
      height: 10,
    })
    await open(imageIcon(id))
    expect(selectedTab()).toBe('Image')
    expect(shownPanel().textContent).toContain('The current picture')
    expect(shownPanel().querySelector('img')!.getAttribute('src')).toContain('svg')
  })

  it('warns about an SVG over 100 KB, and stores it on “Use it anyway”', async () => {
    await open(primeIcon('shop'))
    await showTab('Image')
    await chooseFile(new File([svgOf(150 * 1024)], 'big.svg', { type: 'image/svg+xml' }))
    await until(() => pageText().includes('Every device syncs this picture'))
    expect(() => button('Use this image')).toThrow()
    button('Use it anyway').click()
    await until(() => icon.value.kind === 'image')
    const image = await imagesRepo.get(pickedImage())
    expect(image).toMatchObject({ media_type: 'image/svg+xml', width: 10, height: 10 })
    expect(image!.content.length).toBeGreaterThan(100 * 1024)
  })

  it('refuses an SVG over 1 MB, and a file that is no image', async () => {
    await open(primeIcon('shop'))
    await showTab('Image')
    await chooseFile(new File([svgOf(1024 * 1024 + 10)], 'huge.svg', { type: 'image/svg+xml' }))
    await until(() => document.querySelector('[role=alert]') !== null)
    expect(document.querySelector('[role=alert]')!.textContent).toContain('at most 1.0 MB')

    await chooseFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }))
    await until(() => pageText().includes('This file is not an image.'))
    expect(icon.value).toEqual(primeIcon('shop'))
    expect(await db.exec('SELECT id FROM images')).toEqual([])
  })

  /** A live merchant named `name` whose icon is `image`. */
  async function merchantShowing(name: string, image: UUID) {
    const at = '2026-11-01T10:00:00.000Z'
    await db.run(
      `INSERT INTO tags (id, kind, name, moved_at_utc, icon, created_at_utc, updated_at_utc)
       VALUES (?, 'merchant', ?, ?, ?, ?, ?)`,
      [`m${name.padEnd(11, '_').slice(0, 11)}`, name, at, JSON.stringify(imageIcon(image)), at, at],
    )
  }
  const inUse = () =>
    shownPanel().querySelector<HTMLElement>('[role=group][aria-label="Pictures in use"]')
  const imageCount = async () =>
    (await db.exec<{ n: number }>('SELECT COUNT(*) AS n FROM images'))[0]!.n

  it('TAGS-04.14 the Image tab first offers the pictures in use; picking one sets the icon, closes and stores nothing', async () => {
    const logo = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: svgOf(100),
      width: 10,
      height: 10,
    })
    const word = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: wordSvg(WORD),
      width: 256,
      height: 256,
      source: wordSource(WORD),
    })
    await merchantShowing('Revolut', logo)
    await merchantShowing('C&A', word)
    await open(primeIcon('shop'))
    await showTab('Image')
    await until(() => inUse() !== null)

    // Uploads and words alike, before the file upload.
    const tiles = [...inUse()!.querySelectorAll('button')]
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual([
      'Picture used by Revolut',
      'Picture used by C&A',
    ])
    expect(tiles[0]!.title).toBe('Used by Revolut')
    expect(tiles.every((t) => t.getAttribute('aria-pressed') === 'false')).toBe(true)
    const upload = button('Choose a picture file')
    expect(inUse()!.compareDocumentPosition(upload) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    tiles[0]!.click()
    await settle()
    expect(icon.value).toEqual(imageIcon(logo))
    expect(visible.value).toBe(false)
    expect(await imageCount()).toBe(2)
  })

  it('TAGS-04.14 shows the current picture selected among those in use', async () => {
    const logo = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: svgOf(100),
      width: 10,
      height: 10,
    })
    await merchantShowing('Revolut', logo)
    await open(imageIcon(logo))
    expect(selectedTab()).toBe('Image')
    await until(() => inUse() !== null)
    expect(button('Picture used by Revolut').getAttribute('aria-pressed')).toBe('true')
  })

  it('TAGS-04.14 with no picture in use the Image tab shows only the upload', async () => {
    const read = vi.spyOn(looksRepo, 'picturesInUse')
    await open(primeIcon('shop'))
    await showTab('Image')
    // The tab asked, and heard there is none.
    await until(() => read.mock.results.length > 0)
    expect(await read.mock.results[0]!.value).toEqual([])
    await settle()
    expect(inUse()).toBeNull()
    expect(shownPanel().textContent).toContain('Choose a file')
  })

  const notInUse = () =>
    shownPanel().querySelector<HTMLElement>('[role=group][aria-label="Pictures not in use"]')
  const liveImages = async () =>
    (await db.exec<{ id: UUID }>('SELECT id FROM images WHERE deleted_at_utc IS NULL ORDER BY id')).map(
      (row) => row.id,
    )

  /** An uploaded picture no owner uses, created at `at`. */
  async function spare(n: number, at: string): Promise<UUID> {
    const image = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle r="${n}"/></svg>`,
      width: 10,
      height: 10,
    })
    await db.run('UPDATE images SET created_at_utc = ? WHERE id = ?', [at, image])
    return image
  }

  it('TAGS-04.16 the Image tab lists the pictures not in use after those in use; Delete deletes one at once, with no question', async () => {
    const logo = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: svgOf(100),
      width: 10,
      height: 10,
    })
    await merchantShowing('Revolut', logo)
    const old = await spare(1, '2026-01-01T00:00:00.000Z')
    const word = await imagesRepo.put({
      mediaType: 'image/svg+xml',
      content: wordSvg(WORD),
      width: 256,
      height: 256,
      source: wordSource(WORD),
    })
    await db.run('UPDATE images SET created_at_utc = ? WHERE id = ?', ['2026-02-01T00:00:00.000Z', word])
    await open(primeIcon('shop'))
    await showTab('Image')
    await until(() => notInUse() !== null)

    // Oldest first, uploads and words alike, between those in use and the upload.
    const tiles = [...notInUse()!.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')]
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual([
      'Unused picture 1',
      'Unused word “C&A”',
    ])
    expect(inUse()!.compareDocumentPosition(notInUse()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const upload = button('Choose a picture file')
    expect(notInUse()!.compareDocumentPosition(upload) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    button('Delete unused picture 1').click()
    await until(() => notInUse()?.querySelectorAll('button[aria-pressed]').length === 1)
    // Deleted at once: no question asked, the dialog stays open on the Image tab, the icon is unchanged.
    expect(pageText()).not.toMatch(/Delete .*\?/)
    expect(await liveImages()).toEqual([logo, word].sort())
    expect(await imagesRepo.get(old)).toBeNull()
    expect(visible.value).toBe(true)
    expect(selectedTab()).toBe('Image')
    expect(icon.value).toEqual(primeIcon('shop'))

    button('Delete the word “C&A”').click()
    await until(() => notInUse() === null)
    expect(await liveImages()).toEqual([logo])
    // The picture in use offers no delete.
    expect(inUse()!.textContent).not.toContain('Delete')
    expect(inUse()!.querySelectorAll('button')).toHaveLength(1)
  })

  /** The Undo offer the Image tab shows after a delete, if any. */
  const undoOffer = () => shownPanel().querySelector<HTMLElement>('[role=status]')

  it('TAGS-04.20 after Delete the tab says “Picture deleted” with Undo; Undo brings the picture back', async () => {
    const old = await spare(1, '2026-01-01T00:00:00.000Z')
    await open(primeIcon('shop'))
    await showTab('Image')
    await until(() => notInUse() !== null)
    expect(undoOffer()).toBeNull()

    button('Delete unused picture 1').click()
    await until(() => undoOffer() !== null)
    expect(undoOffer()!.textContent).toContain('Picture deleted')
    expect(undoOffer()!.textContent).toContain('10 s')
    expect(await imagesRepo.get(old)).toBeNull()
    expect(notInUse()).toBeNull()

    undoOffer()!.querySelector<HTMLButtonElement>('button[aria-label=Undo]')!.click()
    await until(() => notInUse() !== null && undoOffer() === null)
    expect(await imagesRepo.get(old)).not.toBeNull()
    expect(button('Unused picture 1')).toBeTruthy()
    expect(visible.value).toBe(true)
    expect(icon.value).toEqual(primeIcon('shop'))
  })

  it('TAGS-04.20 the Undo offer goes after 10 seconds, and a later Delete takes it over', async () => {
    const first = await spare(1, '2026-01-01T00:00:00.000Z')
    const second = await spare(2, '2026-02-01T00:00:00.000Z')
    await open(primeIcon('shop'))
    await showTab('Image')
    await until(() => notInUse() !== null)
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      button('Delete unused picture 1').click()
      await until(() => undoOffer() !== null)
      vi.advanceTimersByTime(4000)
      await settle()
      expect(undoOffer()!.textContent).toContain('6 s')
      // The second delete offers its own Undo, for the whole time again.
      button('Delete unused picture 1').click()
      await until(() => notInUse() === null)
      expect(undoOffer()!.textContent).toContain('10 s')
      vi.advanceTimersByTime(10_000)
      await settle()
      expect(undoOffer()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
    expect(await imagesRepo.get(first)).toBeNull()
    expect(await imagesRepo.get(second)).toBeNull()
  })

  it('TAGS-04.16 picking a picture not in use sets the icon, closes and stores nothing', async () => {
    const old = await spare(1, '2026-01-01T00:00:00.000Z')
    await open(primeIcon('shop'))
    await showTab('Image')
    await until(() => notInUse() !== null)
    button('Unused picture 1').click()
    await settle()
    expect(icon.value).toEqual(imageIcon(old))
    expect(visible.value).toBe(false)
    expect(await imageCount()).toBe(1)
  })

  it('TAGS-04.16 the picture of the icon being chosen is not offered for deleting', async () => {
    const picked = await spare(1, '2026-01-01T00:00:00.000Z')
    const other = await spare(2, '2026-02-01T00:00:00.000Z')
    // The owner's dialog holds `picked`, not saved yet: nothing else uses it.
    await open(imageIcon(picked))
    expect(selectedTab()).toBe('Image')
    await until(() => notInUse() !== null)
    const tiles = [...notInUse()!.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')]
    expect(tiles).toHaveLength(1)
    tiles[0]!.click()
    await settle()
    expect(icon.value).toEqual(imageIcon(other))
  })

  it('TAGS-04.16 a picture used by the time Delete is pressed is kept, and the lists are read again', async () => {
    const old = await spare(1, '2026-01-01T00:00:00.000Z')
    await open(primeIcon('shop'))
    await showTab('Image')
    await until(() => notInUse() !== null)
    // Another tab gives it to a merchant meanwhile.
    await merchantShowing('Revolut', old)
    button('Delete unused picture 1').click()
    await until(() => notInUse() === null && inUse() !== null)
    expect(await imagesRepo.get(old)).not.toBeNull()
    expect(button('Picture used by Revolut')).toBeTruthy()
  })

  it('stores a raster picture as the browser encoded it', async () => {
    await open(primeIcon('shop'))
    await showTab('Image')
    const photo = new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' })
    await chooseFile(photo)
    await until(() => pageText().includes('Use this image'))
    expect(encodeRaster).toHaveBeenCalledWith(photo)
    expect(pageText()).toContain('64 × 64')
    button('Use logo.png as the icon').click()
    await until(() => icon.value.kind === 'image')
    expect(await imagesRepo.get(pickedImage())).toMatchObject({
      media_type: 'image/png',
      content: 'iVBORw0KGgoAAAANSUhEUg==',
      width: 64,
      height: 64,
      source: null,
    })
  })
})
