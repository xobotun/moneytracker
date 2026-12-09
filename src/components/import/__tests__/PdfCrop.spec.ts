import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { UUID } from '@/db/uuid'
import PdfCrop from '../PdfCrop.vue'

const mocks = vi.hoisted(() => ({
  bytes: null as Uint8Array | null,
  contentOf: [] as string[],
  rendered: [] as { bytes: ArrayBuffer; area: unknown }[],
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
    const canvas = document.createElement('canvas')
    canvas.id = 'the-crop'
    return canvas
  },
}))

const FILE = '0192f3c0-0000-7000-8000-000000000001' as UUID
const AREA = { page: 2, top: 640, bottom: 612 }

beforeEach(() => {
  mocks.bytes = null
  mocks.contentOf = []
  mocks.rendered = []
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
    wrapper.unmount()
  })

  it('shows nothing without a staged PDF', async () => {
    const wrapper = mount(PdfCrop, { props: { fileId: FILE, area: AREA, alt: 'The raw line' } })
    await flushPromises()
    expect(mocks.rendered).toHaveLength(0)
    expect(wrapper.find('canvas').exists()).toBe(false)
  })
})
