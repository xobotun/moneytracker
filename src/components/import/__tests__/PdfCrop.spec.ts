import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { UUID } from '@/db/uuid'
import PdfCrop from '../PdfCrop.vue'

const mocks = vi.hoisted(() => ({
  bytes: null as Uint8Array | null,
  contentOf: [] as string[],
  rendered: [] as { bytes: ArrayBuffer; area: unknown }[],
  gate: null as Promise<void> | null,
  failure: null as Error | null,
}))

vi.mock('@/db/init', () => ({
  initStagingDatabase: async () => {},
  getImportStagingRepository: () => ({
    content: async (id: string) => {
      mocks.contentOf.push(id)
      return mocks.bytes
    },
  }),
}))
vi.mock('@/import/pdfText', () => ({
  loadPdfjs: async () => ({}),
  renderArea: async (bytes: ArrayBuffer, area: unknown) => {
    mocks.rendered.push({ bytes, area })
    if (mocks.gate !== null) await mocks.gate
    if (mocks.failure !== null) throw mocks.failure
    const canvas = document.createElement('canvas')
    canvas.id = 'the-crop'
    canvas.width = 1836
    return canvas
  },
}))

const FILE = '0192f3c0-0000-7000-8000-000000000001' as UUID
const AREA = { page: 2, top: 640, bottom: 612 }

beforeEach(() => {
  mocks.bytes = null
  mocks.contentOf = []
  mocks.rendered = []
  mocks.gate = null
  mocks.failure = null
})

describe('PdfCrop', () => {
  it("renders the line's area", async () => {
    mocks.bytes = new Uint8Array([1, 2, 3])
    const wrapper = mount(PdfCrop, {
      props: { fileId: FILE, area: AREA, alt: 'The raw line' },
      attachTo: document.body,
    })
    await flushPromises()
    expect(mocks.contentOf).toEqual([FILE])
    expect(mocks.rendered).toHaveLength(1)
    expect(mocks.rendered[0]!.area).toEqual(AREA)
    expect([...new Uint8Array(mocks.rendered[0]!.bytes)]).toEqual([1, 2, 3])
    const canvas = wrapper.find('canvas')
    expect(canvas.element.id).toBe('the-crop')
    expect(canvas.attributes('role')).toBe('img')
    expect(canvas.attributes('aria-label')).toBe('The raw line')
    // On a phone the image keeps a readable width inside a sideways-scrolling band; from md it fits.
    // Drawn at three times the PDF's size, shown at 1.5 times it: half the canvas's pixels, never squeezed.
    expect((canvas.element as HTMLCanvasElement).style.width).toBe('918px')
    expect(canvas.classes()).toContain('max-w-none')
    expect(wrapper.get('div').classes()).toContain('overflow-x-auto')
    wrapper.unmount()
  })

  it('shows nothing without a staged PDF', async () => {
    const wrapper = mount(PdfCrop, { props: { fileId: FILE, area: AREA, alt: 'The raw line' } })
    await flushPromises()
    expect(mocks.rendered).toHaveLength(0)
    expect(wrapper.find('canvas').exists()).toBe(false)
  })

  /** A render held until `release` is called. */
  function hold() {
    let release = () => {}
    mocks.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    return release
  }

  it('shows no canvas when unmounted before the render resolves', async () => {
    mocks.bytes = new Uint8Array([1])
    const release = hold()
    const wrapper = mount(PdfCrop, {
      props: { fileId: FILE, area: AREA, alt: 'x' },
      attachTo: document.body,
    })
    await flushPromises()
    wrapper.unmount()
    release()
    await flushPromises()
    expect(document.body.querySelector('canvas')).toBeNull()
  })

  it('shows no canvas of an area the line has left before its render resolves', async () => {
    mocks.bytes = new Uint8Array([1])
    const release = hold()
    const wrapper = mount(PdfCrop, {
      props: { fileId: FILE, area: AREA, alt: 'x' },
      attachTo: document.body,
    })
    await flushPromises()
    mocks.bytes = null // the new file is not staged
    await wrapper.setProps({ fileId: '0192f3c0-0000-7000-8000-000000000002' as UUID })
    release()
    await flushPromises()
    expect(wrapper.find('canvas').exists()).toBe(false)
    wrapper.unmount()
  })

  it('warns and shows nothing when drawing fails', async () => {
    mocks.bytes = new Uint8Array([1])
    mocks.failure = new Error('draw failed')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapper = mount(PdfCrop, { props: { fileId: FILE, area: AREA, alt: 'x' } })
    await flushPromises()
    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(warn).toHaveBeenCalledWith("Could not draw the PDF's line.", mocks.failure)
    warn.mockRestore()
  })

  it('does not warn when the PDF is not staged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mount(PdfCrop, { props: { fileId: FILE, area: AREA, alt: 'x' } })
    await flushPromises()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
