import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const jsqr = vi.hoisted(() => vi.fn())
vi.mock('jsqr', () => ({ default: jsqr }))

import { CAMERA_UNAVAILABLE, startCameraScan } from '../qrScan'

function fakeTrack() {
  return { stop: vi.fn() }
}

function fakeStream(track = fakeTrack()) {
  return { stream: { getTracks: () => [track] } as unknown as MediaStream, track }
}

function fakeVideo() {
  const video = document.createElement('video')
  Object.defineProperty(video, 'videoWidth', { value: 640 })
  Object.defineProperty(video, 'videoHeight', { value: 480 })
  video.play = vi.fn().mockResolvedValue(undefined)
  return video
}

describe('startCameraScan', () => {
  let getUserMedia: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    jsqr.mockReset()
    getUserMedia = vi.fn()
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          drawImage: () => {},
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(4),
            width: w,
            height: h,
          }),
        }) as unknown as CanvasRenderingContext2D,
    )
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('SYNC-14.3 hands over the text of a code a frame holds, and stops the camera when told to', async () => {
    const { stream, track } = fakeStream()
    getUserMedia.mockResolvedValue(stream)
    jsqr.mockReturnValue({ data: 'some text' })
    const seen: string[] = []
    const video = fakeVideo()
    const scan = startCameraScan(video, (t) => seen.push(t))
    await scan.started
    await vi.advanceTimersByTimeAsync(600)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen[0]).toBe('some text')
    expect(track.stop).not.toHaveBeenCalled()
    scan.stop()
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(video.srcObject).toBeNull()
    const count = seen.length
    await vi.advanceTimersByTimeAsync(1000)
    expect(seen.length).toBe(count)
    scan.stop()
    expect(track.stop).toHaveBeenCalledTimes(1)
  })

  it('SYNC-14.3 a stop before the browser answered the permission question leaves no camera on', async () => {
    const { stream, track } = fakeStream()
    let answer: (s: MediaStream) => void = () => {}
    getUserMedia.mockReturnValue(new Promise<MediaStream>((r) => (answer = r)))
    const scan = startCameraScan(fakeVideo(), () => {})
    await vi.advanceTimersByTimeAsync(0)
    scan.stop()
    answer(stream)
    await scan.started
    expect(track.stop).toHaveBeenCalledTimes(1)
  })

  it('SYNC-14.3 a refused camera fails with a fixed word that holds none of the browser\'s text', async () => {
    getUserMedia.mockRejectedValue(new Error('Permission denied by token ghp_SECRET'))
    const scan = startCameraScan(fakeVideo(), () => {})
    await expect(scan.started).rejects.toThrow(CAMERA_UNAVAILABLE)
    const error = await scan.started.then(
      () => null,
      (e: Error) => e,
    )
    expect(error?.message).not.toContain('SECRET')
  })

  it('SYNC-14.3 a browser with no camera API fails the same way', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
    const scan = startCameraScan(fakeVideo(), () => {})
    await expect(scan.started).rejects.toThrow(CAMERA_UNAVAILABLE)
  })
})
