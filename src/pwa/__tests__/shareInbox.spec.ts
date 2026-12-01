// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { readSharedInbox } from '../shareInbox'

describe('readSharedInbox', () => {
  it('no Cache Storage gives no files', async () => {
    const inbox = await readSharedInbox(undefined)

    expect(inbox.files).toEqual([])
    await expect(inbox.clear()).resolves.toBeUndefined()
  })

  it('no inbox gives no files and creates none', async () => {
    const open = vi.fn()
    const storage = { has: vi.fn(async () => false), open } as unknown as CacheStorage

    const inbox = await readSharedInbox(storage)

    expect(inbox.files).toEqual([])
    expect(storage.has).toHaveBeenCalledWith('moneytracker-share-inbox')
    expect(open).not.toHaveBeenCalled()
  })
})
