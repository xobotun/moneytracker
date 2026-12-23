// Reading a QR code, for Settings' "Scan QR code" (SYNC-14). jsQR is loaded only when a scan
// starts (`await import('jsqr')`, its own chunk), never at the app's start. What a code holds may
// be a token: this module never logs it and never puts it into an error.

const FRAME_INTERVAL_MS = 250
/** Frames are read at most this wide: jsQR's cost grows with the pixels. */
const MAX_FRAME_WIDTH = 960

type JsQR = (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null

async function loadDecoder(): Promise<JsQR> {
  const mod = await import('jsqr')
  return mod.default as unknown as JsQR
}

export interface CameraScan {
  /** Stops the camera and the reading. Safe at any moment, also before the camera answered, and twice. */
  stop: () => void
  /** Resolves once frames are being read; rejects when the camera cannot be used (no detail kept). */
  started: Promise<void>
}

export const CAMERA_UNAVAILABLE = 'camera-unavailable'

/** Reads frames of the back camera into `video` and calls `onText` with each code's text found. */
export function startCameraScan(video: HTMLVideoElement, onText: (text: string) => void): CameraScan {
  let stopped = false
  let stream: MediaStream | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let canvas: HTMLCanvasElement | null = null

  function stop(): void {
    stopped = true
    if (timer !== null) clearInterval(timer)
    timer = null
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    video.srcObject = null
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
      canvas = null
    }
  }

  const started = (async () => {
    const devices = navigator.mediaDevices
    if (!devices?.getUserMedia) throw new Error(CAMERA_UNAVAILABLE)
    const decode = await loadDecoder()
    if (stopped) return
    let got: MediaStream
    try {
      got = await devices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    } catch {
      throw new Error(CAMERA_UNAVAILABLE)
    }
    if (stopped) {
      // Stopped while the browser asked for permission: the camera must not stay on.
      got.getTracks().forEach((t) => t.stop())
      return
    }
    stream = got
    video.srcObject = got
    try {
      await video.play()
    } catch {
      // A browser that refuses autoplay of a muted inline video is not known; keep reading.
    }
    if (stopped) return
    const c = document.createElement('canvas')
    canvas = c
    timer = setInterval(() => {
      if (stopped || video.videoWidth === 0 || video.videoHeight === 0) return
      const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth)
      c.width = Math.round(video.videoWidth * scale)
      c.height = Math.round(video.videoHeight * scale)
      const ctx = c.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(video, 0, 0, c.width, c.height)
      const image = ctx.getImageData(0, 0, c.width, c.height)
      const code = decode(image.data, image.width, image.height)
      if (code) onText(code.data)
    }, FRAME_INTERVAL_MS)
  })()

  return { stop, started }
}

/** The text of the QR code in a picture the user picked, or null when none is found or the file is not an image. */
export async function readCodeFromPicture(file: Blob): Promise<string | null> {
  const decode = await loadDecoder()
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return null
  }
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, 1))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(bitmap.width * scale))
    c.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0, c.width, c.height)
    const image = ctx.getImageData(0, 0, c.width, c.height)
    const code = decode(image.data, image.width, image.height)
    c.width = 0
    c.height = 0
    return code ? code.data : null
  } finally {
    bitmap.close()
  }
}
